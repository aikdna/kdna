"use strict";
const {assessLoaderCompatibility}=require('../../loader-compatibility.js');
const strict=require('./strict-input.js'),contract=require('../sections/contract.json'),Cbor=require('./cbor.js');
const validators=require('./native-whole-validators.cjs'),F=require('./failure-state.js');
const {digest}=require('./digests.js');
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
function need(ok,code='SECTION_INDEX_INCONSISTENT',diagnostic=null){if(!ok)F.fail(code,diagnostic);}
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
function scalars(value,shape,depth=0,path=''){need(depth<=64,'READ_CORE_INVALID',path?{subject:null,field:sanitizeDiagnosticText(path+' (max depth exceeded)')}:null);if(shape.$ref){const n=shape.$ref.slice(8);if(n==='Identifier')need(strict.identifier(value),'READ_CORE_INVALID',path?{subject:null,field:sanitizeDiagnosticText(path+' (invalid Identifier)')}:null);if(['EntryName','RuntimeMandatoryEntryName'].includes(n))need(strict.entryName(value),'READ_CORE_INVALID',path?{subject:null,field:sanitizeDiagnosticText(path+' (invalid '+n+')')}:null);if(n==='Timestamp')need(strict.validTimestamp(value),'READ_CORE_INVALID',path?{subject:null,field:sanitizeDiagnosticText(path+' (invalid Timestamp)')}:null);return scalars(value,contract.types[n],depth,path);}if(typeof value==='string')need(strict.scalarString(value),'READ_CORE_INVALID',path?{subject:null,field:sanitizeDiagnosticText(path+' (invalid string)')}:null);if(value&&typeof value==='object'){if(shape.properties)for(const [k,c]of Object.entries(shape.properties))if(Object.hasOwn(value,k))scalars(value[k],c,depth+1,path+'/'+escapePointer(k));if(Array.isArray(value)&&shape.items)for(let i=0;i<value.length;i++)scalars(value[i],shape.items,depth+1,path+'/'+i);}for(const c of shape.allOf??[])scalars(value,c,depth,path);for(const c of shape.oneOf??shape.anyOf??[]){const s=c.$ref?contract.types[c.$ref.slice(8)]:c;if(s.type&&(s.type==='null'?value!==null:s.type==='array'?!Array.isArray(value):typeof value!==s.type))continue;if(s.properties&&Object.entries(s.properties).some(([k,x])=>Object.hasOwn(x,'const')&&Object.hasOwn(value??{},k)&&value[k]!==x.const))continue;scalars(value,c,depth,path);}}

function validate(name,value){strict.assertStrictJson(value);if(typeof validators[name]!=='function')throw new Error('INTERNAL_NATIVE_SCHEMA_ROOT');if(!validators[name](value))need(false,'SECTION_TYPED_SHAPE',shapeDiagnostic(name,validators[name].errors?.[0]));scalars(value,contract.types[name],0,rootPrefix(name));return value;}
function keys(v,ks){need(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k)),'UNKNOWN_OR_MISSING_FIELD');}
const utf8=strict.compareUtf8;
function sortedUnique(xs){need(xs.every((v,i)=>typeof v==='string'&&(i===0||utf8(xs[i-1],v)<0)),'KEY_ORDER_OR_DUPLICATE');}
module.exports={isFailure:e=>F.info(e)?.kind==='section',failureInfo:F.info,strict,contract,validate,assertLoaderCompatible,shapeDiagnostic,shape:validate,keys,need,utf8,sortedUnique,sha:digest,decode:Cbor.decodePayload,tableKeys:{sections:'section_id',topics:'judgment_id',node_sections:'node_ref'},rowNames:{sections:'Representation06DataSectionRow',topics:'Representation06TopicRow',node_sections:'Representation06NodeSectionRow'}};
