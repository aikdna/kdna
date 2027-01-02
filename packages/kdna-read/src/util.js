'use strict';
const schema = require('../schema/read-contract-0.6.4.schema.json');
const tuple = Object.freeze(Object.fromEntries(schema.$defs.VersionTuple.required.map(k=>[k,schema.$defs.VersionTuple.properties[k].const])));
const utf8 = new TextEncoder();
function scalar(s) { if(typeof s!=='string')return false;for(let i=0;i<s.length;i++){const n=s.charCodeAt(i);if(n>=0xd800&&n<=0xdbff){const m=s.charCodeAt(++i);if(!(m>=0xdc00&&m<=0xdfff))return false;}else if(n>=0xdc00&&n<=0xdfff)return false;}return true; }
function identifier(s){return scalar(s)&&s.length>0&&utf8.encode(s).length<=256&&!/[\u0000-\u001f\u007f-\u009f]/.test(s);}
function uint(x){return Number.isSafeInteger(x)&&x>=0;}
function freeze(x){if(x&&typeof x==='object'&&!Object.isFrozen(x)){for(const v of Object.values(x))freeze(v);Object.freeze(x);}return x;}
// CAPACITY FIX: the projection copy was bounded by a JSON VALUE-visit ledger
// (++count > 100000). That is the same cost-measure defect as Core's MAX_VALUES: the Read
// body of a large but lawful asset was refused because of how many values it has, not
// because of its size. The bound is now the canonical-JSON byte size of the value being
// copied, aligned with Container 0.6.0's 24 MiB logical total ceiling (16 MiB per single
// entry). Depth, string-byte, symbol, data-only-property and canonical-array-shape checks
// are unchanged, and the array-item cap stays at 10,000.
const MAX_BYTES = 24 * 1024 * 1024;
function jsonStringUtf8Bytes(s,checkLimit){
 let raw=0,json=2;
 for(let i=0;i<s.length;i++){
  const n=s.charCodeAt(i);
  if(n>=0xd800&&n<=0xdbff){
   const m=s.charCodeAt(++i);
   if(!(m>=0xdc00&&m<=0xdfff))throw Error('INVALID_JSON');
   raw+=4;json+=4;
  }else if(n>=0xdc00&&n<=0xdfff){
   throw Error('INVALID_JSON');
  }else if(n<0x80){
   raw+=1;
   if(n===0x22||n===0x5c||n===0x08||n===0x09||n===0x0a||n===0x0c||n===0x0d)json+=2;
   else if(n<0x20)json+=6;
   else json+=1;
  }else if(n<0x800){
   raw+=2;json+=2;
  }else{
   raw+=3;json+=3;
  }
 }
 if(checkLimit&&raw>1048576)throw Error('INVALID_JSON');
 return json;
}
function clone(input){
 const seen=new Set();let bytes=0;
 const charge=cost=>{bytes+=cost;if(bytes>MAX_BYTES)throw Error('INVALID_JSON');};
 function copy(x,depth){
  if(depth>64)throw Error('INVALID_JSON');
  if(x===null||x===true){charge(4);return x;}
  if(x===false){charge(5);return x;}
  if(typeof x==='number'){if(!Number.isFinite(x))throw Error('INVALID_JSON');charge(JSON.stringify(x).length);return x;}
  if(typeof x==='string'){charge(jsonStringUtf8Bytes(x,true));return x;}
  if(!x||typeof x!=='object'||seen.has(x)||Object.getOwnPropertySymbols(x).length)throw Error('INVALID_JSON');
  seen.add(x);const array=Array.isArray(x),keys=Object.getOwnPropertyNames(x).filter(k=>!array||k!=='length');
  if(array&&(x.length>10000||keys.length!==x.length||keys.some((k,i)=>k!==String(i))))throw Error('INVALID_JSON');
  const result=array?[]:{};
  charge(2);let index=0;
  for(const key of keys){const d=Object.getOwnPropertyDescriptor(x,key);if(!d||!Object.hasOwn(d,'value')||!scalar(key))throw Error('INVALID_JSON');charge((index?1:0)+(array?0:jsonStringUtf8Bytes(key,false)+1));Object.defineProperty(result,key,{value:copy(d.value,depth+1),enumerable:true,writable:true,configurable:true});index++;}
  seen.delete(x);return result;
 }
 return copy(input,0);
}
function jcs(input){
 const x=clone(input),chunks=[];
 function encode(v){
  if(Array.isArray(v)){
   chunks.push('[');
   for(let i=0;i<v.length;i++){if(i)chunks.push(',');encode(v[i]);}
   chunks.push(']');
   return;
  }
  if(v&&typeof v==='object'){
   chunks.push('{');
   const ks=Object.keys(v).sort();
   for(let i=0;i<ks.length;i++){if(i)chunks.push(',');chunks.push(JSON.stringify(ks[i]),':');encode(v[ks[i]]);}
   chunks.push('}');
   return;
  }
  chunks.push(JSON.stringify(v));
 }
 encode(x);
 return chunks.join('');
}
// Pure-JS FIPS 180-4 SHA-256 (zero static node:* imports for browser sandbox purity),
// with optional process.getBuiltinModule('crypto') fast path when running in Node.
const SHA256_K=new Uint32Array([
 0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
 0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
 0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
 0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
 0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
 0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
 0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
 0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
]);
const SHA256_HEX=Array.from({length:256},(_,i)=>i.toString(16).padStart(2,'0'));
function sha256CompressBlock(state,block,offset,w){
 for(let i=0;i<16;i++){
  const j=offset+(i<<2);
  w[i]=((block[j]<<24)|(block[j+1]<<16)|(block[j+2]<<8)|block[j+3])>>>0;
 }
 for(let i=16;i<64;i++){
  const x=w[i-15];
  const s0=(((x>>>7)|(x<<25))^((x>>>18)|(x<<14))^(x>>>3))>>>0;
  const y=w[i-2];
  const s1=(((y>>>17)|(y<<15))^((y>>>19)|(y<<13))^(y>>>10))>>>0;
  w[i]=(w[i-16]+s0+w[i-7]+s1)>>>0;
 }
 let a=state[0],b=state[1],c=state[2],d=state[3],e=state[4],f=state[5],g=state[6],h=state[7];
 for(let i=0;i<64;i++){
  const S1=(((e>>>6)|(e<<26))^((e>>>11)|(e<<21))^((e>>>25)|(e<<7)))>>>0;
  const ch=((e&f)^(~e&g))>>>0;
  const temp1=(h+S1+ch+SHA256_K[i]+w[i])>>>0;
  const S0=(((a>>>2)|(a<<30))^((a>>>13)|(a<<19))^((a>>>22)|(a<<10)))>>>0;
  const maj=((a&b)^(a&c)^(b&c))>>>0;
  const temp2=(S0+maj)>>>0;
  h=g;g=f;f=e;e=(d+temp1)>>>0;d=c;c=b;b=a;a=(temp1+temp2)>>>0;
 }
 state[0]=(state[0]+a)>>>0;state[1]=(state[1]+b)>>>0;state[2]=(state[2]+c)>>>0;state[3]=(state[3]+d)>>>0;
 state[4]=(state[4]+e)>>>0;state[5]=(state[5]+f)>>>0;state[6]=(state[6]+g)>>>0;state[7]=(state[7]+h)>>>0;
}
function sha256HexPure(bytes){
 const data=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
 const state=new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
 const buf=new Uint8Array(64);
 const w=new Uint32Array(64);
 const totalBytes=data.length;
 let pos=0,len=totalBytes;
 while(len>=64){sha256CompressBlock(state,data,pos,w);pos+=64;len-=64;}
 let bufLen=0;
 if(len>0){buf.set(data.subarray(pos,pos+len),0);bufLen=len;}
 buf[bufLen++]=0x80;
 if(bufLen>56){buf.fill(0,bufLen,64);sha256CompressBlock(state,buf,0,w);bufLen=0;}
 buf.fill(0,bufLen,56);
 const view=new DataView(buf.buffer);
 view.setUint32(56,Math.floor(totalBytes/0x20000000)>>>0,false);
 view.setUint32(60,(totalBytes<<3)>>>0,false);
 sha256CompressBlock(state,buf,0,w);
 const out=new Uint8Array(32);
 const outView=new DataView(out.buffer);
 for(let i=0;i<8;i++)outView.setUint32(i<<2,state[i],false);
 let hex='';
 for(let i=0;i<32;i++)hex+=SHA256_HEX[out[i]];
 return hex;
}
let _nodeCrypto;
function getNodeCrypto(){
 if(_nodeCrypto!==undefined)return _nodeCrypto;
 try{
  _nodeCrypto=typeof process==='object'&&process!==null&&typeof process.getBuiltinModule==='function'
   ?(process.getBuiltinModule('crypto')??null)
   :null;
 }catch{
  _nodeCrypto=null;
 }
 return _nodeCrypto;
}
function sha256HexBytes(bytes){
 const nc=getNodeCrypto();
 if(nc&&typeof nc.createHash==='function')return nc.createHash('sha256').update(bytes).digest('hex');
 return sha256HexPure(bytes);
}
function sha256JcsDigest(value){
 return 'sha256:'+sha256HexBytes(utf8.encode(jcs(value)));
}
function size(x){return utf8.encode(jcs(x)).length;}
function fixed(n){if(!uint(n)||n>9999999999999999)throw Error('INVALID_COUNT');return String(n).padStart(16,'0');}
function correlation(id){return identifier(id)?{state:'validated',request_id:id}:{state:'unavailable',request_id:null};}
function result(channel,payload,admission=false){const r={channel,[admission?'admitted_request':'envelope']:null,admission_rejection:null,control:null,transport_failure:null};r[channel==='read_envelope'?'envelope':channel==='no_body_control'?'control':channel]=payload;return r;}
function transport(cause,cor,admission=false){return result('transport_failure',{code:'READ_TRANSPORT_FAILURE',semantic_cause:cause,correlation:cor,delivery:'not_confirmed'},admission);}
function diagnostic(code,stage){if(!stage){if(['READ_INPUT_INVALID','READ_SNAPSHOT_UNATTESTED','READ_CORE_CAPABILITY_UNAVAILABLE'].includes(code))stage='input';else if(/UNSUPPORTED_VERSION|MIXED_VERSION/.test(code))stage='version';else if(/CORE_INVALID|INTERPRETATION|STATIC_POLICY|COMPONENT_|METHOD_PRESENCE|R2_|UNSUPPORTED_CRITICAL/.test(code))stage='core';else if(/ASSET_(?:VERSION_)?MISMATCH|SELECTION_/.test(code)&&!code.startsWith('READ_HANDLE'))stage='selection';else if(/HANDLE_(?:UNTRUSTED|VERSION_MISMATCH|STALE|ASSET_MISMATCH|SCOPE_MISMATCH)/.test(code))stage='handle';else if(['READ_PROJECTION_INVALID','READ_UNRESOLVED_EXTERNAL'].includes(code))stage='projection';else if(code==='READ_BUDGET_INSUFFICIENT')stage='budget';else stage='host';}return {code,stage,severity:'error',subject:null,field:null};}
const anchorFor=request=>request.selection===null?{kind:'asset'}:{kind:'judgment',selection:request.selection};
const assessment=()=>({state:'not_evaluated',kind:null,assessor_id:null,evidence_ref:null});
function decodeSemanticValue(node,depth=0){
 if(depth>32||node===null||node===undefined)return null;
 if(typeof node!=='object')return node;
 if(Array.isArray(node))return node.map(item=>decodeSemanticValue(item,depth+1));
 if(node.kind==='text'||node.kind==='number'||node.kind==='boolean')return node.value;
 if(node.kind==='null')return null;
 if(node.kind==='list'&&Array.isArray(node.items))return node.items.map(item=>decodeSemanticValue(item,depth+1));
 if(node.kind==='record'&&Array.isArray(node.fields)){
  const out={};
  for(const field of node.fields)if(field&&typeof field.name==='string')out[field.name]=decodeSemanticValue(field.value,depth+1);
  return out;
 }
 return node;
}
function nonEmptyText(v){return typeof v==='string'&&v.length>0&&scalar(v);}
function extractReadingSections(extensions){
 if(!Array.isArray(extensions))return null;
 const ext=extensions.find(e=>e&&typeof e==='object'&&(e.definition==='kdna.reading-sections/1'||e.id==='extension:reading-sections'||e.id==='kdna.reading-sections/1'));
 if(!ext)return null;
 const decoded=decodeSemanticValue(ext.value);
 const raw=Array.isArray(decoded?.sections)?decoded.sections:Array.isArray(decoded)?decoded:null;
 if(!raw)return null;
 const sections=[];
 for(const item of raw){
  if(!item||typeof item!=='object'||!nonEmptyText(item.title))continue;
  const rawIds=Array.isArray(item.judgment_ids)?item.judgment_ids:Array.isArray(item.judgments)?item.judgments:null;
  if(!rawIds)continue;
  const judgment_ids=rawIds.filter(id=>identifier(id));
  const entry={title:item.title,judgment_ids};
  if(nonEmptyText(item.id))entry.id=item.id;
  if(nonEmptyText(item.number))entry.number=item.number;
  if(nonEmptyText(item.range))entry.range=item.range;
  sections.push(entry);
 }
 return sections.length?sections:null;
}
function normalizeDeferredDisplayName(kind,id,displayName){
 if(!nonEmptyText(displayName))return nonEmptyText(kind)&&nonEmptyText(id)?(id.startsWith(kind+':')?id:kind+':'+id):displayName;
 if(nonEmptyText(kind)&&displayName.startsWith(kind+':'+kind+':'))return displayName.slice(kind.length+1);
 return displayName;
}
function extractTrustSummary(envelope){
 if(!envelope||typeof envelope!=='object')return null;
 const out={};
 if(envelope.states&&typeof envelope.states==='object'){
  if(nonEmptyText(envelope.states.action_authorization))out.action_authorization=envelope.states.action_authorization;
  if(nonEmptyText(envelope.states.confirmation))out.confirmation=envelope.states.confirmation;
 }
 const ver=envelope.verification;
 if(ver&&typeof ver==='object'){
  const originVer=ver.origin_verification&&typeof ver.origin_verification==='object'?ver.origin_verification:ver;
  const sig=originVer.signature_integrity?.status;
  const chk=originVer.checksum_integrity?.status;
  const sem=originVer.semantic_status;
  if(nonEmptyText(sig))out.signature_status=sig;
  if(nonEmptyText(chk))out.checksum_status=chk;
  if(nonEmptyText(sem))out.semantic_status=sem;
 }
 return Object.keys(out).length?out:null;
}
function extractAssetOrientationFields({assetDecl,asset_index,shared_declarations,revisions}={}){
 const out={};
 const v=assetDecl&&typeof assetDecl==='object'?(assetDecl.role==='asset_declaration'?assetDecl.value:assetDecl):null;
 if(v&&typeof v==='object'){
  if(nonEmptyText(v.asset_uid))out.asset_uid=v.asset_uid;
  if(nonEmptyText(v.summary))out.summary=v.summary;
  const purpose=v.kernel?.purpose?.statement;
  if(nonEmptyText(purpose))out.purpose=purpose;
  const scopeStmt=v.scope?.statement;
  if(nonEmptyText(scopeStmt))out.scope=scopeStmt;
  if(Array.isArray(v.languages)){
   const langs=v.languages.filter(l=>nonEmptyText(l));
   if(langs.length)out.languages=langs;
  }
  if(v.creator&&typeof v.creator==='object'){
   const creator={};
   if(nonEmptyText(v.creator.id))creator.id=v.creator.id;
   if(nonEmptyText(v.creator.name))creator.name=v.creator.name;
   if(nonEmptyText(v.creator.kind))creator.kind=v.creator.kind;
   if(Object.keys(creator).length)out.creator=creator;
  }
  if(v.license&&typeof v.license==='object'){
   const lic={};
   if(nonEmptyText(v.license.identifier))lic.identifier=v.license.identifier;
   if(nonEmptyText(v.license.uri))lic.uri=v.license.uri;
   if(Object.keys(lic).length)out.license=lic;
  }
  if(nonEmptyText(v.created_at))out.created_at=v.created_at;
  if(nonEmptyText(v.updated_at))out.updated_at=v.updated_at;
  if(v.history&&typeof v.history==='object'){
   const history={};
   if(nonEmptyText(v.history.coverage))history.coverage=v.history.coverage;
   if(nonEmptyText(v.history.statement))history.statement=v.history.statement;
   let revCount=0;
   if(Array.isArray(asset_index)){
    for(const row of asset_index)if(row?.target?.kind==='revision')revCount++;
   }else if(Array.isArray(revisions)){
    revCount=revisions.length;
   }
   if(revCount>0)history.revision_count=revCount;
   if(Array.isArray(revisions)&&revisions.length){
    const last=revisions[revisions.length-1];
    const rv=last?.role==='revision'?last.value:last;
    if(rv&&typeof rv==='object'){
     const latest={};
     if(nonEmptyText(rv.id))latest.id=rv.id;
     if(nonEmptyText(rv.version))latest.version=rv.version;
     if(nonEmptyText(rv.at))latest.at=rv.at;
     if(nonEmptyText(rv.summary))latest.summary=rv.summary;
     if(Object.keys(latest).length)history.latest_revision=latest;
    }
   }
   if(Object.keys(history).length)out.history=history;
  }
 }
 if(Array.isArray(shared_declarations)&&shared_declarations.length){
  const order=[];
  for(const item of shared_declarations){
   const sd=item?.role==='shared_declaration'?item.value:item;
   if(sd&&sd.kind==='value_order'&&sd.applies_to?.kind==='asset'&&Array.isArray(sd.value)){
    for(const entry of sd.value)if(nonEmptyText(entry))order.push(entry);
   }
  }
  if(order.length)out.value_order=order;
 }
 return out;
}
function buildCatalogOverview({asset,asset_index,declarations,shared_declarations,revisions,enriched=false}={}){
 const assetDecl=Array.isArray(declarations)?declarations.find(n=>n&&n.role==='asset_declaration'&&n.value&&typeof n.value==='object'):null;
 const assetEntry=Array.isArray(asset_index)?asset_index.find(d=>d?.target?.kind==='asset'):null;
 const title=nonEmptyText(assetDecl?.value?.title)?assetDecl.value.title:nonEmptyText(assetEntry?.display_name)?assetEntry.display_name:nonEmptyText(asset?.asset_id)?asset.asset_id:null;
 const version=nonEmptyText(assetDecl?.value?.version)?assetDecl.value.version:nonEmptyText(asset?.asset_version)?asset.asset_version:null;
 if(!title||!version)return null;
 const hqRaw=assetDecl?.value?.declarations?.highest_question;
 const highest_question=nonEmptyText(hqRaw)?hqRaw:hqRaw&&typeof hqRaw==='object'&&hqRaw.state==='provided'&&nonEmptyText(hqRaw.value)?hqRaw.value:null;
 const sections=extractReadingSections(assetDecl?.value?.extensions);
 let examples=0,revisionsCount=0;
 if(Array.isArray(asset_index)){
  for(const row of asset_index){
   if(row?.target?.kind==='example')examples++;
   else if(row?.target?.kind==='revision')revisionsCount++;
  }
 }
 const out={title,display_name:title,version};
 if(highest_question)out.highest_question=highest_question;
 if(sections)out.sections=sections;
 out.deferred_counts={total:examples+revisionsCount,examples,revisions:revisionsCount};
 if(enriched){
  Object.assign(out,extractAssetOrientationFields({assetDecl,asset_index,shared_declarations,revisions}));
 }
 return out;
}
const CATALOG_ORIENTATIONS_KEY=Symbol.for('kdna.read.catalogOrientations/1');
const CATALOG_ROUTING_HINTS_KEY=Symbol.for('kdna.read.catalogRoutingHints/1');
const ASSET_OVERVIEW_METADATA_KEY=Symbol.for('kdna.read.assetOverviewMetadata/1');
const SELECTED_EXAMPLES_CHANNEL_KEY=Symbol.for('kdna.read.selectedExamplesChannel/1');
function sharedWeakMap(key){
 return (globalThis[key]??=new WeakMap());
}
sharedWeakMap(CATALOG_ORIENTATIONS_KEY);
function setCatalogOrientation(target,orientation){
 if(target&&typeof target==='object'&&orientation&&typeof orientation==='object')sharedWeakMap(CATALOG_ORIENTATIONS_KEY).set(target,orientation);
}
function getCatalogOrientation(target){
 return target&&typeof target==='object'?sharedWeakMap(CATALOG_ORIENTATIONS_KEY).get(target)??null:null;
}
const CATALOG_WHEN_MAX_UNITS=12;
const CATALOG_WHEN_CJK_WEIGHT=0.5;
const CATALOG_WHEN_PUNCT_CHARS=new Set([...'；。！？;,.—–、，:!?']);
const CATALOG_WHEN_OPEN_BRACKETS=new Set([...'“‘「『《（([']);
const CATALOG_WHEN_DANGLING_ZH_CHARS=new Set([...'的或与及并是在向对为']);
const CATALOG_WHEN_DANGLING_EN_WORDS=new Set([
 'of','to','for','with','and','or','in','on','at','by','from','as',
 'a','an','the','into','onto','about','without','under','over',
 'between','through','across','that','which','when','while','if',
 'is','are','was','were','be','not','nor','but','so','than',
 'per','via','after','before','during','within','against',
 'whether','whose','who','whom','where','how','why','what',
 'your','their','our','its','my','his','her','this','these','those','such',
 'both','either','neither','can','could','will','would','shall','should',
 'may','might','must','do','does','did','has','have','had','been','being',
]);
const CATALOG_WHEN_CJK_RE=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const isWhitespaceChar=ch=>ch<=' '||/\s/u.test(ch);
const isCatalogPunctOrWs=ch=>CATALOG_WHEN_PUNCT_CHARS.has(ch)||isWhitespaceChar(ch)||ch==='-';
const isAsciiAlnum=ch=>(ch>='0'&&ch<='9')||(ch>='A'&&ch<='Z')||(ch>='a'&&ch<='z');
const hasCjkChars=text=>CATALOG_WHEN_CJK_RE.test(text);
function trimTrailingPredicate(text,predicate){
 let end=text.length;
 while(end>0&&predicate(text[end-1]))end--;
 return end===text.length?text:text.slice(0,end);
}
function stripTrailingCatalogPunct(text){
 return trimTrailingPredicate(text,isCatalogPunctOrWs);
}
let graphemeSegmenter;
function getGraphemeSegmenter(){
 if(graphemeSegmenter!==undefined)return graphemeSegmenter;
 try{
  graphemeSegmenter=typeof Intl==='object'&&Intl!==null&&typeof Intl.Segmenter==='function'
   ?new Intl.Segmenter('en',{granularity:'grapheme'})
   :null;
 }catch{
  graphemeSegmenter=null;
 }
 return graphemeSegmenter;
}
// Weighted unit counter aligned with schema/quality-contract.json (catalog_routing):
// count each CJK character as 0.5 unit (CATALOG_WHEN_CJK_WEIGHT), each non-CJK non-ASCII
// letter/number as 1 unit, and each contiguous ASCII word token (including internal [._-]
// and word-internal apostrophes ['’]) as 1 unit; exclude punctuation and whitespace.
// Thus 12 weighted units == 12 English words == 24 CJK characters with smooth mixed scaling.
function catalogWhenTotalWeight(text){
 const normalized=String(text||'').normalize('NFC');
 const seg=getGraphemeSegmenter();
 const graphemes=seg?Array.from(seg.segment(normalized),s=>s.segment):[...normalized];
 let units=0;
 let inAsciiWord=false;
 for(let i=0;i<graphemes.length;i++){
  const g=graphemes[i];
  if(!/[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Control}\p{Punctuation}\p{Symbol}]/u.test(g)){
   if(inAsciiWord&&(g==='.'||g==='_'||g==='-'||g==="'"||g==='’')){
    const next=graphemes[i+1];
    if(!next||!/^[A-Za-z0-9]$/.test(next))inAsciiWord=false;
   }else{
    inAsciiWord=false;
   }
   continue;
  }
  const stripped=g.replace(/[\p{Default_Ignorable_Code_Point}\p{Mark}]/gu,'');
  if(/^[A-Za-z0-9]+$/.test(stripped)){
   if(!inAsciiWord){
    units+=1;
    inAsciiWord=true;
   }
   continue;
  }
  if(CATALOG_WHEN_CJK_RE.test(stripped)){
   inAsciiWord=false;
   units+=CATALOG_WHEN_CJK_WEIGHT;
   continue;
  }
  if(/^[\p{Letter}\p{Number}]/u.test(stripped)){
   inAsciiWord=false;
   units+=1;
   continue;
  }
  inAsciiWord=false;
 }
 return units;
}
const catalogWordSegmenters=new Map();
function getCatalogWordSegmenter(locale){
 if(catalogWordSegmenters.has(locale))return catalogWordSegmenters.get(locale);
 let seg=null;
 try{
  if(typeof Intl==='object'&&Intl!==null&&typeof Intl.Segmenter==='function'){
   seg=new Intl.Segmenter(locale,{granularity:'word'});
  }
 }catch{
  seg=null;
 }
 catalogWordSegmenters.set(locale,seg);
 return seg;
}
function isAsciiWordStart(tok){
 return tok.length>0&&isAsciiAlnum(tok[0])&&!CATALOG_WHEN_CJK_RE.test(tok);
}
function isAsciiWordEnd(tok){
 return tok.length>0&&isAsciiAlnum(tok[tok.length-1])&&!CATALOG_WHEN_CJK_RE.test(tok);
}
function tokenizeCatalogWhen(text,isCjk){
 const segmenter=getCatalogWordSegmenter(isCjk?'zh':'en');
 const raw=segmenter
  ?[...segmenter.segment(text)].map(p=>p.segment)
  :(text.match(/[A-Za-z0-9]+(?:[._\-'’][A-Za-z0-9]+)*|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|\s+|./gu)||[]);
 // Merge ASCII compound tokens split by Intl.Segmenter across [-_.'’] and leading-dot
 // identifiers like `.kdna` so hyphenated words, versions, and contractions never chop.
 const merged=[];
 for(let i=0;i<raw.length;i++){
  const cur=raw[i];
  if(cur==='.'&&i+1<raw.length&&isAsciiWordStart(raw[i+1])){
   const prev=merged.length>0?merged[merged.length-1]:'';
   const prevLast=prev?prev[prev.length-1]:'';
   if(!prev||isWhitespaceChar(prevLast)||CATALOG_WHEN_OPEN_BRACKETS.has(prevLast)||prevLast==='"'||prevLast==="'"){
    merged.push(cur+raw[i+1]);
    i++;
    continue;
   }
  }
  if(
   merged.length>0&&
   (cur==='-'||cur==='_'||cur==='.'||cur==="'"||cur==='’')&&
   i+1<raw.length&&
   isAsciiWordEnd(merged[merged.length-1])&&
   isAsciiWordStart(raw[i+1])
  ){
   merged[merged.length-1]+=cur+raw[i+1];
   i++;
   continue;
  }
  merged.push(cur);
 }
 return merged;
}
function countQuoteSingleAscii(text){
 const chars=[...text];
 let count=0;
 for(let i=0;i<chars.length;i++){
  if(chars[i]!=="'")continue;
  const prev=chars[i-1]||'',next=chars[i+1]||'';
  if(isAsciiAlnum(prev)&&isAsciiAlnum(next))continue;
  if(count%2===0&&isAsciiAlnum(prev)&&(!next||isWhitespaceChar(next)||CATALOG_WHEN_PUNCT_CHARS.has(next)))continue;
  count++;
 }
 return count;
}
function isTrailingStripPunctOrOpen(tok,prefixText){
 if(!tok)return false;
 if(tok==='"')return ([...prefixText].filter(c=>c==='"').length%2)===1;
 if(tok==="'")return (countQuoteSingleAscii(prefixText)%2)===1;
 for(const ch of tok){
  if(!isCatalogPunctOrWs(ch)&&!CATALOG_WHEN_OPEN_BRACKETS.has(ch))return false;
 }
 return true;
}
function isDanglingWordToken(tok,isCjk){
 if(isCjk&&CATALOG_WHEN_DANGLING_ZH_CHARS.has(tok))return true;
 if(/^[A-Za-z]+$/.test(tok)&&CATALOG_WHEN_DANGLING_EN_WORDS.has(tok.toLowerCase()))return true;
 return false;
}
function stripCatalogWhenTail(text,isCjk,maxUnits=CATALOG_WHEN_MAX_UNITS){
 const base=stripTrailingCatalogPunct(text).trim();
 if(!base)return '';
 const tokens=tokenizeCatalogWhen(base,isCjk);
 const minFloor=isCjk?Math.min(3,Math.max(1.5,maxUnits*0.25)):Math.min(3,Math.max(2,Math.floor(maxUnits*0.25)));
 let end=tokens.length;
 let weight=catalogWhenTotalWeight(base);
 while(end>0){
  const tok=tokens[end-1];
  const current=tokens.slice(0,end).join('');
  const isPunctOrOpen=isTrailingStripPunctOrOpen(tok,current);
  const isDanglingWord=!isPunctOrOpen&&isDanglingWordToken(tok,isCjk);
  if(!isPunctOrOpen&&!isDanglingWord)break;
  const tokWeight=isPunctOrOpen?0:catalogWhenTotalWeight(tok);
  if(isDanglingWord&&weight-tokWeight<minFloor)break;
  weight-=tokWeight;
  end--;
 }
 return tokens.slice(0,end).join('').trim();
}
function stripTrailingOpenDelimiters(text){
 let out=text.trimEnd();
 while(out.length>0){
  const last=out[out.length-1];
  if(CATALOG_WHEN_OPEN_BRACKETS.has(last)){
   out=out.slice(0,-1).trimEnd();
   continue;
  }
  if(last==='"'&&([...out].filter(c=>c==='"').length%2)===1){
   out=out.slice(0,-1).trimEnd();
   continue;
  }
  if(last==="'"&&(countQuoteSingleAscii(out)%2)===1){
   out=out.slice(0,-1).trimEnd();
   continue;
  }
  break;
 }
 return out;
}
const CATALOG_WHEN_OPEN_TO_CLOSE=new Map([['“','”'],['‘','’'],['「','」'],['『','』'],['《','》'],['（','）'],['(',')'],['[',']']]);
const CATALOG_WHEN_ASYM_CLOSE=new Set(CATALOG_WHEN_OPEN_TO_CLOSE.values());
function balanceTruncatedQuotes(text){
 let out=stripTrailingOpenDelimiters(text).trim();
 const chars=[...out];
 const stack=[];
 for(let i=0;i<chars.length;i++){
  const ch=chars[i];
  const prev=chars[i-1]||'',next=chars[i+1]||'';
  if(CATALOG_WHEN_OPEN_TO_CLOSE.has(ch)){
   stack.push(CATALOG_WHEN_OPEN_TO_CLOSE.get(ch));
  }else if(ch==='’'){
   if(isAsciiAlnum(prev)&&isAsciiAlnum(next))continue;
   const idx=stack.lastIndexOf('’');
   if(idx!==-1)stack.splice(idx,1);
  }else if(CATALOG_WHEN_ASYM_CLOSE.has(ch)){
   const idx=stack.lastIndexOf(ch);
   if(idx!==-1)stack.splice(idx,1);
  }else if(ch==='"'){
   const idx=stack.lastIndexOf('"');
   if(idx!==-1)stack.splice(idx,1);
   else stack.push('"');
  }else if(ch==="'"){
   if(isAsciiAlnum(prev)&&isAsciiAlnum(next))continue;
   const idx=stack.lastIndexOf("'");
   if(idx===-1&&isAsciiAlnum(prev)&&(!next||isWhitespaceChar(next)||CATALOG_WHEN_PUNCT_CHARS.has(next)))continue;
   if(idx!==-1)stack.splice(idx,1);
   else stack.push("'");
  }
 }
 while(stack.length>0)out+=stack.pop();
 return out;
}
function extractCatalogWhenCue(scopeStatement,maxUnits=CATALOG_WHEN_MAX_UNITS,focus=null){
 if(!nonEmptyText(scopeStatement))return undefined;
 const clean=scopeStatement.replace(/\s+/g,' ').trim();
 if(!clean)return undefined;
 if(nonEmptyText(focus)&&clean===focus.replace(/\s+/g,' ').trim())return undefined;
 const totalWeight=catalogWhenTotalWeight(clean);
 if(totalWeight===0)return undefined;
 if(totalWeight<=maxUnits)return clean;
 const isCjk=hasCjkChars(clean);
 const clauses=clean.split(/(?<=[；。！？;—–、，])|(?<=[.,:])(?=\s|$)/u);
 let out='';
 for(const clause of clauses){
  const candidate=stripTrailingCatalogPunct(out+clause);
  if(catalogWhenTotalWeight(candidate)<=maxUnits)out+=clause;
  else break;
 }
 out=stripCatalogWhenTail(out,isCjk,maxUnits);
 if(out&&catalogWhenTotalWeight(out)>=Math.min(7,maxUnits*0.45))return balanceTruncatedQuotes(out)+'…';
 const tokens=tokenizeCatalogWhen(clean,isCjk);
 const kept=[];
 let w=0;
 const tokenBudget=isCjk?Math.max(CATALOG_WHEN_CJK_WEIGHT,maxUnits-CATALOG_WHEN_CJK_WEIGHT):Math.max(1,maxUnits-1);
 for(const tok of tokens){
  const tw=catalogWhenTotalWeight(tok);
  if(w+tw>tokenBudget){
   if(kept.some(t=>catalogWhenTotalWeight(t)>0))break;
   if(isCjk){
    let partial='';
    for(const ch of [...tok]){
     const cw=catalogWhenTotalWeight(ch);
     if(w+cw>tokenBudget)break;
     partial+=ch;w+=cw;
    }
    if(partial)kept.push(partial);
   }else{
    kept.push(tok);
   }
   break;
  }
  kept.push(tok);w+=tw;
 }
 const acc=stripCatalogWhenTail(kept.join(''),isCjk,maxUnits);
 return acc?balanceTruncatedQuotes(acc)+'…':undefined;
}
function extractCatalogRoutingHints({ir,assetDecl,relationships,sections,catalog,maxWhenUnits=CATALOG_WHEN_MAX_UNITS}={}){
 const nodes=Array.isArray(ir?.nodes)?ir.nodes:[];
 const catalogRows=Array.isArray(catalog)?catalog:(Array.isArray(ir?.catalog)?ir.catalog:[]);
 const declNode=assetDecl??nodes.find(n=>n?.role==='asset_declaration')??null;
 const declVal=declNode?.role==='asset_declaration'?declNode.value:declNode;
 const relList=Array.isArray(relationships)?relationships:(Array.isArray(ir?.relationships)?ir.relationships:nodes.filter(n=>n?.role==='relationship').map(n=>n.value));
 const sectionList=Array.isArray(sections)?sections:(extractReadingSections(declVal?.extensions)??[]);
 const judgmentById=new Map();
 for(const node of nodes){
  if(node?.role==='judgment'&&node.value&&nonEmptyText(node.value.id))judgmentById.set(node.value.id,node.value);
 }
 const sectionById=new Map();
 for(let i=0;i<sectionList.length;i++){
  const sec=sectionList[i];
  const label=nonEmptyText(sec?.number)?sec.number:(nonEmptyText(sec?.id)?sec.id:String(i+1));
  for(const jid of sec?.judgment_ids??[])if(nonEmptyText(jid)&&!sectionById.has(jid))sectionById.set(jid,label);
 }
 const conflictIds=new Set(),qualifyIds=new Set(),calibrationIds=new Set(),calibrationReasonIds=new Set();
 for(const node of nodes){
  if(node?.role==='reason'&&node.value&&node.value.role==='calibration'){
   if(nonEmptyText(node.value.judgment_ref))calibrationIds.add(node.value.judgment_ref);
   if(nonEmptyText(node.owner_judgment_id))calibrationIds.add(node.owner_judgment_id);
   if(node.owner?.kind==='judgment'&&nonEmptyText(node.owner.id))calibrationIds.add(node.owner.id);
   if(nonEmptyText(node.value.id))calibrationReasonIds.add(node.value.id);
  }
 }
 if(calibrationReasonIds.size){
  for(const [jid,j] of judgmentById.entries()){
   if(Array.isArray(j?.reason_refs)&&j.reason_refs.some(ref=>calibrationReasonIds.has(ref)))calibrationIds.add(jid);
  }
 }
 for(const rel of relList){
  if(!rel||typeof rel!=='object')continue;
  const term=typeof rel.kind==='string'?rel.kind:rel.kind?.term;
  const participants=Array.isArray(rel.participants)?rel.participants:[];
  if(term==='conflict'){
   for(const p of participants)if(nonEmptyText(p?.judgment_ref))conflictIds.add(p.judgment_ref);
  }else if(term==='qualify'){
   for(const p of participants){
    const roleTerm=typeof p?.role==='string'?p.role:p?.role?.term;
    if(roleTerm==='qualified'&&nonEmptyText(p?.judgment_ref))qualifyIds.add(p.judgment_ref);
   }
  }
 }
 const hints={};
 const ids=catalogRows.length?catalogRows.map(c=>c?.judgment_id).filter(nonEmptyText):[...judgmentById.keys()];
 for(const jid of ids){
  const j=judgmentById.get(jid);
  const entry={};
  const when=extractCatalogWhenCue(j?.scope?.statement,maxWhenUnits,j?.focus??null);
  if(when)entry.when=when;
  if(sectionById.has(jid))entry.section=sectionById.get(jid);
  if(conflictIds.has(jid))entry.has_conflict=true;
  if(qualifyIds.has(jid))entry.has_qualify=true;
  if(j?.boundaries?.state==='provided'&&Array.isArray(j.boundaries.value)&&j.boundaries.value.length>0)entry.has_boundary=true;
  if(j?.exceptions?.state==='provided'&&Array.isArray(j.exceptions.value)&&j.exceptions.value.length>0)entry.has_exception=true;
  if(calibrationIds.has(jid))entry.has_calibration=true;
  if(Object.keys(entry).length)hints[jid]=entry;
 }
 return hints;
}
sharedWeakMap(CATALOG_ROUTING_HINTS_KEY);
function setCatalogRoutingHints(target,hints){
 if(target&&typeof target==='object'&&hints&&typeof hints==='object')sharedWeakMap(CATALOG_ROUTING_HINTS_KEY).set(target,hints);
}
function getCatalogRoutingHints(target){
 return target&&typeof target==='object'?sharedWeakMap(CATALOG_ROUTING_HINTS_KEY).get(target)??null:null;
}
function extractOverviewStrings(value){
 if(Array.isArray(value))return value.filter(nonEmptyText);
 if(nonEmptyText(value))return [value];
 return [];
}
function extractAssetOverviewMetadata({assetDecl,ir,asset_index,declarations,shared_declarations,revisions,sources,examples,relationships,boundaries,misuse}={}){
 const nodes=Array.isArray(ir?.nodes)?ir.nodes:[];
 const indexRows=Array.isArray(asset_index)?asset_index:(Array.isArray(ir?.asset_index)?ir.asset_index:[]);
 const declNode=assetDecl??(Array.isArray(declarations)?declarations.find(n=>n?.role==='asset_declaration'):null)??nodes.find(n=>n?.role==='asset_declaration')??null;
 const declVal=declNode?.role==='asset_declaration'?declNode.value:declNode;
 const sdNodes=Array.isArray(shared_declarations)?shared_declarations:nodes.filter(n=>n?.role==='shared_declaration');
 const revNodes=Array.isArray(revisions)?revisions:nodes.filter(n=>n?.role==='revision');
 const srcNodes=Array.isArray(sources)?sources:nodes.filter(n=>n?.role==='source');
 const exNodes=Array.isArray(examples)?examples:nodes.filter(n=>n?.role==='example');
 const relList=Array.isArray(relationships)?relationships:(Array.isArray(ir?.relationships)?ir.relationships:nodes.filter(n=>n?.role==='relationship').map(n=>n.value));
 const boundaryNodes=Array.isArray(boundaries)?boundaries:nodes.filter(n=>n?.role==='boundary');
 const misuseNodes=Array.isArray(misuse)?misuse:nodes.filter(n=>n?.role==='misuse');

 const indexByKey=new Map();
 for(const row of indexRows){
  if(row?.target?.kind&&row?.target?.id)indexByKey.set(`${row.target.kind}:${row.target.id}`,row);
 }

 const orientation=extractAssetOrientationFields({assetDecl:declNode,asset_index:indexRows,shared_declarations:sdNodes,revisions:revNodes});
 const hqRaw=declVal?.declarations?.highest_question;
 const highest_question=nonEmptyText(hqRaw)?hqRaw:hqRaw&&typeof hqRaw==='object'&&hqRaw.state==='provided'&&nonEmptyText(hqRaw.value)?hqRaw.value:undefined;
 const sections=extractReadingSections(declVal?.extensions)??undefined;

 const worldview=[];
 const valueOrderAsset=[];
 const valueOrderAll=[];
 const sharedHeaderList=[];
 for(const item of sdNodes){
  const sd=item?.role==='shared_declaration'?item.value:item;
  if(!sd||typeof sd!=='object')continue;
  if(sd.kind==='worldview'){
   const vals=extractOverviewStrings(sd.value);
   if(vals.length)worldview.push(...vals);
   else if(nonEmptyText(sd.statement))worldview.push(sd.statement);
  }else if(sd.kind==='value_order'){
   const vals=extractOverviewStrings(sd.value).length?extractOverviewStrings(sd.value):(Array.isArray(sd.items)?sd.items.filter(nonEmptyText):(nonEmptyText(sd.statement)?[sd.statement]:[]));
   if(vals.length){
    valueOrderAll.push(...vals);
    if(sd.applies_to?.kind==='asset')valueOrderAsset.push(...vals);
   }
  }
  const hdr={};
  if(nonEmptyText(sd.id))hdr.id=sd.id;
  if(nonEmptyText(sd.kind))hdr.kind=sd.kind;
  if(nonEmptyText(sd.name))hdr.name=sd.name;
  if(sd.applies_to&&typeof sd.applies_to==='object')hdr.applies_to=clone(sd.applies_to);
  if(nonEmptyText(sd.subject?.statement))hdr.summary=sd.subject.statement;
  else if(nonEmptyText(sd.statement))hdr.summary=sd.statement;
  else if(nonEmptyText(sd.value))hdr.summary=sd.value;
  if(Array.isArray(sd.value))hdr.item_count=sd.value.length;
  if(Object.keys(hdr).length)sharedHeaderList.push(hdr);
 }
 const value_order=valueOrderAsset.length?valueOrderAsset:valueOrderAll;

 const isAssetOwned=n=>{
  if(!n||typeof n!=='object')return false;
  if(n.role==='boundary'||n.role==='misuse')return n.owner?.kind==='asset'&&n.activation?.kind!=='exception';
  return !n.owner_ref||n.owner_ref?.kind==='asset'||n.applies_to?.kind==='asset';
 };
 const boundaryHeaders=[];
 const seenBoundary=new Set();
 for(const item of boundaryNodes){
  if(!isAssetOwned(item))continue;
  const b=item?.role==='boundary'?item.value:item;
  if(!b||typeof b!=='object')continue;
  const key=b.id??b.statement;
  if(key&&seenBoundary.has(key))continue;
  if(key)seenBoundary.add(key);
  const hdr={};
  if(nonEmptyText(b.id))hdr.id=b.id;
  if(nonEmptyText(b.effect))hdr.effect=b.effect;
  if(nonEmptyText(b.statement))hdr.statement=b.statement;
  if(Object.keys(hdr).length)boundaryHeaders.push(hdr);
 }
 if(!boundaryHeaders.length&&declVal?.declarations?.boundaries?.state==='provided'&&Array.isArray(declVal.declarations.boundaries.value)){
  for(const b of declVal.declarations.boundaries.value){
   if(nonEmptyText(b))boundaryHeaders.push({statement:b});
   else if(b&&typeof b==='object'){
    const hdr={};
    if(nonEmptyText(b.id))hdr.id=b.id;
    if(nonEmptyText(b.effect))hdr.effect=b.effect;
    if(nonEmptyText(b.statement))hdr.statement=b.statement;
    if(Object.keys(hdr).length)boundaryHeaders.push(hdr);
   }
  }
 }

 const misuseHeaders=[];
 const seenMisuse=new Set();
 for(const item of misuseNodes){
  if(!isAssetOwned(item))continue;
  const m=item?.role==='misuse'?item.value:item;
  if(!m||typeof m!=='object')continue;
  const key=m.id??m.statement;
  if(key&&seenMisuse.has(key))continue;
  if(key)seenMisuse.add(key);
  const hdr={};
  if(nonEmptyText(m.id))hdr.id=m.id;
  if(nonEmptyText(m.statement))hdr.statement=m.statement;
  if(Object.keys(hdr).length)misuseHeaders.push(hdr);
 }
 if(!misuseHeaders.length&&declVal?.declarations?.misuse?.state==='provided'&&Array.isArray(declVal.declarations.misuse.value)){
  for(const m of declVal.declarations.misuse.value){
   if(nonEmptyText(m))misuseHeaders.push({statement:m});
   else if(m&&typeof m==='object'){
    const hdr={};
    if(nonEmptyText(m.id))hdr.id=m.id;
    if(nonEmptyText(m.statement))hdr.statement=m.statement;
    if(Object.keys(hdr).length)misuseHeaders.push(hdr);
   }
  }
 }

 const conflicts=[];
 for(const rel of relList){
  if(!rel||typeof rel!=='object')continue;
  const term=typeof rel.kind==='string'?rel.kind:rel.kind?.term;
  if(term!=='conflict')continue;
  const entry={};
  if(nonEmptyText(rel.id))entry.id=rel.id;
  entry.participants=(Array.isArray(rel.participants)?rel.participants:[]).map(p=>p?.judgment_ref).filter(nonEmptyText);
  if(nonEmptyText(rel.statement))entry.statement=rel.statement;
  const eff=typeof rel.effect==='string'?rel.effect:rel.effect?.term;
  if(nonEmptyText(eff))entry.effect=eff;
  conflicts.push(entry);
 }

 const revisionHeaders=[];
 for(const item of revNodes){
  const rv=item?.role==='revision'?item.value:item;
  if(!rv||typeof rv!=='object')continue;
  const hdr={};
  if(nonEmptyText(rv.id))hdr.id=rv.id;
  const ver=nonEmptyText(rv.version)?rv.version:nonEmptyText(rv.to_version)?rv.to_version:undefined;
  if(ver)hdr.version=ver;
  if(nonEmptyText(rv.judgment_version))hdr.judgment_version=rv.judgment_version;
  const at=nonEmptyText(rv.at)?rv.at:nonEmptyText(rv.date)?rv.date:nonEmptyText(rv.recorded_at)?rv.recorded_at:undefined;
  if(at)hdr.at=at;
  const sum=nonEmptyText(rv.summary)?rv.summary:nonEmptyText(rv.statement)?rv.statement:nonEmptyText(rv.note)?rv.note:undefined;
  if(sum)hdr.summary=sum;
  if(Object.keys(hdr).length)revisionHeaders.push(hdr);
 }

 const sourceHeaders=[];
 for(const item of srcNodes){
  const s=item?.role==='source'?item.value:item;
  if(!s||typeof s!=='object')continue;
  const hdr={};
  if(nonEmptyText(s.id))hdr.id=s.id;
  if(nonEmptyText(s.kind))hdr.kind=s.kind;
  const name=nonEmptyText(s.name)?s.name:nonEmptyText(s.title)?s.title:undefined;
  if(name)hdr.name=name;
  if(nonEmptyText(s.identity))hdr.identity=s.identity;
  if(nonEmptyText(s.version))hdr.version=s.version;
  const author=nonEmptyText(s.author)?s.author:nonEmptyText(s.author?.name)?s.author.name:undefined;
  if(author)hdr.author=author;
  const uri=nonEmptyText(s.uri)?s.uri:nonEmptyText(s.url)?s.url:undefined;
  if(uri)hdr.uri=uri;
  if(nonEmptyText(s.published_at))hdr.published_at=s.published_at;
  if(Object.keys(hdr).length)sourceHeaders.push(hdr);
 }

 const exampleHeaders=[];
 for(const item of exNodes){
  const ex=item?.role==='example'?item.value:item;
  if(!ex||typeof ex!=='object'||!nonEmptyText(ex.id))continue;
  const idxEntry=indexByKey.get(`example:${ex.id}`);
  const hdr={
   id:ex.id,
   display_name:normalizeDeferredDisplayName('example',ex.id,idxEntry?.display_name??ex.title??ex.name??ex.id),
  };
  if(nonEmptyText(ex.kind))hdr.example_kind=ex.kind;
  const ownerJid=item?.owner?.kind==='judgment'&&nonEmptyText(item.owner.id)
   ?item.owner.id
   :(idxEntry?.owner?.kind==='judgment'&&nonEmptyText(idxEntry.owner.id)?idxEntry.owner.id:undefined);
  if(ownerJid)hdr.owner_judgment_id=ownerJid;
  const adopted=Array.isArray(ex.adopted_judgments)
   ?[...new Set(ex.adopted_judgments.map(a=>a?.judgment_id??a?.judgment_ref).filter(nonEmptyText))]
   :[];
  if(adopted.length)hdr.adopted_judgment_ids=adopted;
  exampleHeaders.push(hdr);
 }

 const meta={};
 if(Object.keys(orientation).length)meta.orientation=orientation;
 if(highest_question)meta.highest_question=highest_question;
 if(sections)meta.sections=sections;
 if(worldview.length)meta.worldview=worldview;
 if(value_order.length)meta.value_order=value_order;
 if(boundaryHeaders.length)meta.boundaries=boundaryHeaders;
 if(misuseHeaders.length)meta.misuse=misuseHeaders;
 if(conflicts.length)meta.conflicts=conflicts;
 if(revisionHeaders.length)meta.revisions=revisionHeaders;
 if(sharedHeaderList.length)meta.shared_declarations=sharedHeaderList;
 if(sourceHeaders.length)meta.sources=sourceHeaders;
 if(exampleHeaders.length)meta.examples=exampleHeaders;
 return meta;
}
sharedWeakMap(ASSET_OVERVIEW_METADATA_KEY);
function setAssetOverviewMetadata(target,meta){
 if(target&&typeof target==='object'&&meta&&typeof meta==='object')sharedWeakMap(ASSET_OVERVIEW_METADATA_KEY).set(target,meta);
}
function getAssetOverviewMetadata(target){
 return target&&typeof target==='object'?sharedWeakMap(ASSET_OVERVIEW_METADATA_KEY).get(target)??null:null;
}
sharedWeakMap(SELECTED_EXAMPLES_CHANNEL_KEY);
function setSelectedExamples(target,examples){
 if(target&&typeof target==='object'&&Array.isArray(examples))sharedWeakMap(SELECTED_EXAMPLES_CHANNEL_KEY).set(target,examples);
}
function getSelectedExamples(target){
 return target&&typeof target==='object'?sharedWeakMap(SELECTED_EXAMPLES_CHANNEL_KEY).get(target)??null:null;
}
function extractSelectedExamplesFromIR(ir,selectedIds){
 if(!Array.isArray(ir?.nodes)||!selectedIds||!selectedIds.size)return [];
 const out=[];
 const seen=new Set();
 for(const node of ir.nodes){
  if(node?.role!=='example'||!node.value||typeof node.value!=='object'||!nonEmptyText(node.value.id))continue;
  const ex=node.value;
  const ownedBySel=(node.owner?.kind==='judgment'&&selectedIds.has(node.owner.id))||(nonEmptyText(node.owner_judgment_id)&&selectedIds.has(node.owner_judgment_id));
  const adoptedBySel=Array.isArray(ex.adopted_judgments)&&ex.adopted_judgments.some(a=>selectedIds.has(a?.judgment_id??a?.judgment_ref));
  if((ownedBySel||adoptedBySel)&&!seen.has(ex.id)){
   seen.add(ex.id);
   out.push(clone(ex));
  }
 }
 return out;
}
module.exports={schema,tuple,scalar,identifier,uint,freeze,clone,jcs,sha256JcsDigest,sha256HexPure,size,fixed,correlation,result,transport,diagnostic,assessment,anchorFor,MAX_BYTES,CATALOG_WHEN_MAX_UNITS,CATALOG_WHEN_CJK_WEIGHT,catalogWhenTotalWeight,buildCatalogOverview,extractReadingSections,normalizeDeferredDisplayName,extractTrustSummary,extractAssetOrientationFields,setCatalogOrientation,getCatalogOrientation,balanceTruncatedQuotes,extractCatalogWhenCue,extractCatalogRoutingHints,setCatalogRoutingHints,getCatalogRoutingHints,extractAssetOverviewMetadata,setAssetOverviewMetadata,getAssetOverviewMetadata,setSelectedExamples,getSelectedExamples,extractSelectedExamplesFromIR};
