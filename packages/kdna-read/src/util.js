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
// copied, with the same 8 MiB ceiling the container already declares for one entry. Depth,
// string-byte, symbol, data-only-property and canonical-array-shape checks are unchanged,
// and the array-item cap stays at 10,000.
const MAX_BYTES = 8 * 1024 * 1024;
function clone(input){
 const seen=new Set();let bytes=0;
 const charge=cost=>{bytes+=cost;if(bytes>MAX_BYTES)throw Error('INVALID_JSON');};
 function copy(x,depth){
  if(depth>64)throw Error('INVALID_JSON');
  if(x===null||typeof x==='boolean'){charge(utf8.encode(JSON.stringify(x)).length);return x;}
  if(typeof x==='number'){if(!Number.isFinite(x))throw Error('INVALID_JSON');charge(utf8.encode(JSON.stringify(x)).length);return x;}
  if(typeof x==='string'){if(!scalar(x)||utf8.encode(x).length>1048576)throw Error('INVALID_JSON');charge(utf8.encode(JSON.stringify(x)).length);return x;}
  if(!x||typeof x!=='object'||seen.has(x)||Object.getOwnPropertySymbols(x).length)throw Error('INVALID_JSON');
  seen.add(x);const array=Array.isArray(x),keys=Object.getOwnPropertyNames(x).filter(k=>!array||k!=='length');
  if(array&&(x.length>10000||keys.length!==x.length||keys.some((k,i)=>k!==String(i))))throw Error('INVALID_JSON');
  const result=array?[]:{};
  charge(2);let index=0;
  for(const key of keys){const d=Object.getOwnPropertyDescriptor(x,key);if(!d||!Object.hasOwn(d,'value')||!scalar(key))throw Error('INVALID_JSON');charge((index?1:0)+(array?0:utf8.encode(JSON.stringify(key)).length+1));Object.defineProperty(result,key,{value:copy(d.value,depth+1),enumerable:true,writable:true,configurable:true});index++;}
  seen.delete(x);return result;
 }
 return copy(input,0);
}
function jcs(input){const x=clone(input);function encode(v){if(Array.isArray(v))return '['+v.map(encode).join(',')+']';if(v&&typeof v==='object')return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+encode(v[k])).join(',')+'}';return JSON.stringify(v);}return encode(x);}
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
const catalogOrientations=new WeakMap();
function setCatalogOrientation(target,orientation){
 if(target&&typeof target==='object'&&orientation&&typeof orientation==='object')catalogOrientations.set(target,orientation);
}
function getCatalogOrientation(target){
 return target&&typeof target==='object'?catalogOrientations.get(target)??null:null;
}
module.exports={schema,tuple,scalar,identifier,uint,freeze,clone,jcs,size,fixed,correlation,result,transport,diagnostic,assessment,anchorFor,MAX_BYTES,buildCatalogOverview,extractReadingSections,normalizeDeferredDisplayName,extractTrustSummary,extractAssetOrientationFields,setCatalogOrientation,getCatalogOrientation};
