'use strict';
const crypto=require('node:crypto');
const {assessLoaderCompatibility}=require('../loader-compatibility.js');
const strict=require('./strict-input.js'),contract=require('./sections/contract.json'),Cbor=require('./cbor.js');
const {createValidator}=require('./schema-validator.js');
let _wholeValidators=null,_nativeWholeValidators=null,_specialReady=false;const validators=new Map(),sharedValidatorCtx={regexCache:new Map(),metaCache:new WeakMap(),immCache:new WeakMap(),boundedImm:new WeakSet()},failures=new WeakSet(),shapeCache=new WeakMap(),specialTypes=new Set(['Identifier','EntryName','RuntimeMandatoryEntryName','Timestamp']),frozenScalarValid=new Map(),frozenTypeValid=new Map();
const wholeValidators=()=>_wholeValidators??(_wholeValidators=require('./sections/validators.cjs'));
const nativeWholeValidators=()=>_nativeWholeValidators??(_nativeWholeValidators=require('./browser-native/native-whole-validators.cjs'));
function sanitizeDiagnosticText(text){
  // eslint-disable-next-line no-control-regex -- Strip C0/DEL so diagnostic.field stays valid Text.
  const clean=String(text).replace(/[\u0000-\u001f\u007f]/g,' ');
  return clean.length>512?clean.slice(0,512):clean;
}
function escapePointer(segment){return String(segment).replace(/~/g,'~0').replace(/\//g,'~1');}
function rootPrefix(name){return name==='Manifest06Candidate'||name==='ProtectedManifest06Candidate'?'/manifest':'/'+name;}
function shapeDiagnostic(name,error){
  const root=rootPrefix(name);
  const pointer=typeof error?.instancePath==='string'?error.instancePath:'';
  const missing=error?.keyword==='required'&&error?.params?.missingProperty!==undefined?'/'+escapePointer(error.params.missingProperty):'';
  let summary='schema mismatch';
  if(error?.keyword==='required')summary='missing required property';
  else if(error?.keyword==='type'&&error.params?.type!==undefined)summary='expected '+String(error.params.type);
  else if(error?.keyword==='const'&&error.params?.allowedValue!==undefined)summary='expected const '+JSON.stringify(error.params.allowedValue);
  else if(error?.keyword==='enum')summary='unexpected enum value';
  else if(error?.keyword==='additionalProperties')summary='unexpected additional property';
  else if(error?.keyword==='pattern')summary='pattern mismatch';
  else if(error?.keyword&&error.params?.limit!==undefined)summary=String(error.keyword)+' '+String(error.params.limit);
  else if(typeof error?.keyword==='string'&&error.keyword.length>0)summary=error.keyword;
  return {subject:null,field:sanitizeDiagnosticText(root+pointer+missing+' ('+summary+')')};
}
function need(ok,code='SECTION_INDEX_INCONSISTENT',diagnostic=null){if(!ok){const e=new Error(code);e.code=code;if(diagnostic)e.diagnostic=diagnostic;failures.add(e);throw e;}}
function assertLoaderCompatible(manifest){
  strict.assertStrictJson(manifest);
  if(!manifest||typeof manifest!=='object'||Array.isArray(manifest))return;
  const compat=assessLoaderCompatibility(manifest);
  if(compat.loader_compatible===false){
    need(false,'LOADER_VERSION_UNSUPPORTED',{
      subject:null,
      field:sanitizeDiagnosticText('/manifest/compatibility/min_loader_version (requires '+compat.min_loader_version+'; current loader '+compat.loader_version+')'),
    });
  }
}
function directHasSpecial(s){if(!s||typeof s!=='object')return false;if(s.$ref)return specialTypes.has(s.$ref.slice(8));if(s.properties&&Object.values(s.properties).some(directHasSpecial))return true;if(s.items&&directHasSpecial(s.items))return true;if((s.allOf??[]).some(directHasSpecial))return true;if((s.oneOf??s.anyOf??[]).some(directHasSpecial))return true;return false;}
function canReachSpecial(shape){if(!_specialReady){_specialReady=true;let changed=true;const entries=Object.entries(contract.types);while(changed){changed=false;for(let i=0;i<entries.length;i++){const [n,t]=entries[i];if(!specialTypes.has(n)&&directHasSpecial(t)){specialTypes.add(n);changed=true;}}}}return directHasSpecial(shape);}
const emptyInfo=Object.freeze({ref:null,props:null,items:null,all:null,branches:null});
function shapeInfo(shape){if(!shape||typeof shape!=='object')return emptyInfo;let info=shapeCache.get(shape);if(info)return info;const props=shape.properties?Object.entries(shape.properties).filter(([,c])=>canReachSpecial(c)):null,all=shape.allOf?shape.allOf.filter(c=>canReachSpecial(c)):null,rawBranches=shape.oneOf??shape.anyOf??null;const branches=rawBranches?rawBranches.filter(c=>canReachSpecial(c)).map(c=>{const s=(c&&typeof c==='object'&&c.$ref?contract.types[c.$ref.slice(8)]:c)||{};const consts=s.properties?Object.entries(s.properties).filter(([,x])=>x&&typeof x==='object'&&Object.hasOwn(x,'const')).map(([k,x])=>[k,x.const]):null;return {c,type:s.type??null,consts:consts&&consts.length?consts:null};}):null;const items=shape.items&&canReachSpecial(shape.items)?shape.items:null;info={ref:shape.$ref?shape.$ref.slice(8):null,props:props&&props.length?props:null,items,all:all&&all.length?all:null,branches:branches&&branches.length?branches:null};shapeCache.set(shape,info);return info;}
function failScalar(prefix,segs,startDepth,depth,suffix){
  let out=prefix;
  for(let i=startDepth;i<depth;i++){
    const seg=segs[i];
    out+='/'+(typeof seg==='number'?seg:escapePointer(seg));
  }
  need(false,'READ_CORE_INVALID',out?{subject:null,field:sanitizeDiagnosticText(out+suffix)}:null);
}
const frozenScalarShapeValid=new Map();
function scalarsWalk(value,shape,depth,segs,prefix,startDepth,seen){if(depth>64)failScalar(prefix,segs,startDepth,depth,' (max depth exceeded)');const vh=value&&typeof value==='object'?strict.verifiedFrozenHeight(value):-1;const cacheable=vh>=0&&depth+vh<=64;const arrCache=cacheable&&Array.isArray(value);if(cacheable&&((seen!==null&&seen.get(shape)?.has(value))||(arrCache&&frozenScalarShapeValid.get(shape)?.has(value))))return;const info=shapeInfo(shape);if(info.ref){const n=info.ref;if(n==='Identifier'){if(!strict.identifier(value))failScalar(prefix,segs,startDepth,depth,' (invalid Identifier)');}else if(n==='EntryName'||n==='RuntimeMandatoryEntryName'){if(!strict.entryName(value))failScalar(prefix,segs,startDepth,depth,' (invalid '+n+')');}else if(n==='Timestamp'){if(!strict.validTimestamp(value))failScalar(prefix,segs,startDepth,depth,' (invalid Timestamp)');}else if(canReachSpecial(contract.types[n])){if(cacheable&&strict.isVerifiedFrozen(value)){let ws=frozenScalarValid.get(n);if(ws?.has(value))return;scalarsWalk(value,contract.types[n],depth,segs,prefix,startDepth,seen);if(!ws){ws=new WeakSet();frozenScalarValid.set(n,ws);}ws.add(value);}else scalarsWalk(value,contract.types[n],depth,segs,prefix,startDepth,seen);}if(cacheable){if(arrCache){let fsw=frozenScalarShapeValid.get(shape);if(!fsw){fsw=new WeakSet();frozenScalarShapeValid.set(shape,fsw);}fsw.add(value);}else if(depth>=1&&vh>=2){if(seen===null)seen=new Map();let sw=seen.get(shape);if(!sw){sw=new Set();seen.set(shape,sw);}sw.add(value);}}return;}if(value&&typeof value==='object'){if(info.props)for(let i=0;i<info.props.length;i++){const [k,c]=info.props[i];if(Object.hasOwn(value,k)){segs[depth]=k;scalarsWalk(value[k],c,depth+1,segs,prefix,startDepth,seen);}}if(info.items&&Array.isArray(value))for(let i=0;i<value.length;i++){segs[depth]=i;scalarsWalk(value[i],info.items,depth+1,segs,prefix,startDepth,seen);}}if(info.all)for(let i=0;i<info.all.length;i++)scalarsWalk(value,info.all[i],depth,segs,prefix,startDepth,seen);if(info.branches)for(let i=0;i<info.branches.length;i++){const b=info.branches[i];if(b.type&&(b.type==='null'?value!==null:b.type==='array'?!Array.isArray(value):typeof value!==b.type))continue;if(b.consts&&value&&typeof value==='object'){let skip=false;for(let j=0;j<b.consts.length;j++){const [k,cv]=b.consts[j];if(Object.hasOwn(value,k)&&value[k]!==cv){skip=true;break;}}if(skip)continue;}scalarsWalk(value,b.c,depth,segs,prefix,startDepth,seen);}if(cacheable){if(arrCache){let fsw=frozenScalarShapeValid.get(shape);if(!fsw){fsw=new WeakSet();frozenScalarShapeValid.set(shape,fsw);}fsw.add(value);}else if(depth>=1&&vh>=2){if(seen===null)seen=new Map();let sw=seen.get(shape);if(!sw){sw=new Set();seen.set(shape,sw);}sw.add(value);}}}
function scalars(value,shape,depth=0,path=''){scalarsWalk(value,shape,depth,[],path,depth,null);}
function slimCanonicalIR(ir){if(!ir||typeof ir!=='object'||Array.isArray(ir))return ir;const ns=frozenTypeValid.get('IRReadNode'),xs=frozenTypeValid.get('ExpansionTarget');const okN=ns&&Array.isArray(ir.nodes)&&ir.nodes.length>0&&ir.nodes.every(n=>strict.isVerifiedFrozen(n)&&ns.has(n));const okX=xs&&Array.isArray(ir.expansion_targets)&&ir.expansion_targets.length>0&&ir.expansion_targets.every(x=>strict.isVerifiedFrozen(x)&&xs.has(x));return okN||okX?{...ir,...(okN?{nodes:[]}:{}),...(okX?{expansion_targets:[]}:{})}:ir;}
function markFrozenTypeValid(name,value){if(value&&typeof value==='object'&&strict.isVerifiedFrozen(value)){let ts=frozenTypeValid.get(name);if(!ts){ts=new WeakSet();frozenTypeValid.set(name,ts);}ts.add(value);let ws=frozenScalarValid.get(name);if(!ws){ws=new WeakSet();frozenScalarValid.set(name,ws);}ws.add(value);}}
function validateKnownStrict(name,value){if(value&&typeof value==='object'&&strict.isVerifiedFrozen(value)&&frozenTypeValid.get(name)?.has(value))return value;let fn=validators.get(name);if(!fn){const wv=wholeValidators(),nwv=nativeWholeValidators();if(Object.hasOwn(wv,name)&&typeof wv[name]==='function')fn=wv[name];else if(Object.hasOwn(nwv,name)&&typeof nwv[name]==='function')fn=nwv[name];else fn=createValidator({$ref:'#/$defs/'+name},contract.types,{allErrors:false,cacheImmutable:name!=='ExpansionTarget'&&name!=='ExperimentalStoredXrefFrame06'},sharedValidatorCtx);validators.set(name,fn);}let checkVal=value;if(name==='CanonicalIR06Candidate')checkVal=slimCanonicalIR(value);else if((name==='WholeSectionSnapshotData06'||name==='ProtectedPayloadSnapshotData06')&&value&&typeof value==='object'&&!Array.isArray(value)&&strict.isVerifiedFrozen(value.ir)&&frozenTypeValid.get('CanonicalIR06Candidate')?.has(value.ir)){if(name==='WholeSectionSnapshotData06')checkVal={...value,ir:{...value.ir,nodes:[],expansion_targets:[]}};else{const xs=frozenTypeValid.get('ExpansionTarget');const okT=value.expansion_targets===value.ir.expansion_targets||(xs&&Array.isArray(value.expansion_targets)&&value.expansion_targets.every(x=>strict.isVerifiedFrozen(x)&&xs.has(x)));checkVal={...value,...(okT?{expansion_targets:[]}:{}),ir:{...value.ir,nodes:[],expansion_targets:[]}};}}if(!fn(checkVal))need(false,'SECTION_TYPED_SHAPE',shapeDiagnostic(name,fn.errors?.[0]));scalars(checkVal,contract.types[name],0,rootPrefix(name));markFrozenTypeValid(name,value);return value;}
function validate(name,value){if(value&&typeof value==='object'&&strict.isVerifiedFrozen(value)&&frozenTypeValid.get(name)?.has(value))return value;strict.assertStrictJson(value);return validateKnownStrict(name,value);}
function keys(v,ks){need(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k)),'UNKNOWN_OR_MISSING_FIELD');}
const utf8=strict.compareUtf8;
function sortedUnique(xs){need(xs.every((v,i)=>typeof v==='string'&&(i===0||utf8(xs[i-1],v)<0)),'KEY_ORDER_OR_DUPLICATE');}
module.exports={isFailure:e=>failures.has(e),strict,contract,validate,validateKnownStrict,assertLoaderCompatible,shapeDiagnostic,markFrozenTypeValid,shape:validate,keys,need,utf8,sortedUnique,sha:b=>'sha256:'+crypto.createHash('sha256').update(b).digest('hex'),decode:Cbor.decodePayload,tableKeys:{sections:'section_id',topics:'judgment_id',node_sections:'node_ref'},rowNames:{sections:'Representation06DataSectionRow',topics:'Representation06TopicRow',node_sections:'Representation06NodeSectionRow'}};
