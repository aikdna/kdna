'use strict';
const C=require('./section-common.js');
const XREF_SECTION_ID_RE=/^xref:(0|[1-9][0-9]*):(0|[1-9][0-9]*)$/;
const REF_KINDS=new Set(['asset','judgment','result','contract','condition','component','unit','plan','plan_node','policy','branch_entry','candidate','material','shared_declaration','boundary','exception','misuse','reason','source','source_use','resource','relationship','dependency','example','example_result','revision','actor']);
function isPlainObj(v){if(!v||typeof v!=='object'||Array.isArray(v))return false;const p=Object.getPrototypeOf(v);return (p===Object.prototype||p===null)&&Object.getOwnPropertySymbols(v).length===0;}
function isDenseDataArray(a,maxLen){if(!Array.isArray(a)||a.length>maxLen||Object.getOwnPropertySymbols(a).length!==0)return false;const names=Object.getOwnPropertyNames(a);if(names.length!==a.length+1)return false;for(let i=0;i<a.length;i++){const d=Object.getOwnPropertyDescriptor(a,i);if(!d||!Object.hasOwn(d,'value'))return false;}return true;}
function dataProp(o,k){const d=Object.getOwnPropertyDescriptor(o,k);return d&&Object.hasOwn(d,'value')?d.value:undefined;}
function fastCheckStoredXrefFrame(stored,validIds){
  if(!isPlainObj(stored))return false;
  const topKeys=Object.keys(stored);
  if(topKeys.length!==4)return false;
  const sid=dataProp(stored,'section_id'),kind=dataProp(stored,'kind'),dict=dataProp(stored,'scope_dictionary'),recs=dataProp(stored,'records');
  if(typeof sid!=='string'||!XREF_SECTION_ID_RE.test(sid)||kind!=='xref')return false;
  if(!isDenseDataArray(dict,1024)||!isDenseDataArray(recs,1024))return false;
  const checkId=s=>{if(typeof s!=='string')return false;if(validIds.has(s))return true;if(!C.strict.identifier(s))return false;validIds.add(s);return true;};
  for(let i=0;i<dict.length;i++){
    const scope=dict[i];
    if(!isDenseDataArray(scope,10000)||scope.length<1)return false;
    const seen=new Set();
    for(let j=0;j<scope.length;j++){
      const id=scope[j];
      if(!checkId(id)||seen.has(id))return false;
      seen.add(id);
    }
  }
  const okAnchors=new Set(),okTargets=new Set();
  for(let i=0;i<recs.length;i++){
    const rec=recs[i];
    if(!isPlainObj(rec)||Object.keys(rec).length!==3)return false;
    const anchor=dataProp(rec,'anchor'),target=dataProp(rec,'target'),sIdx=dataProp(rec,'scope_index');
    if(typeof sIdx!=='number'||!Number.isInteger(sIdx)||sIdx<0||sIdx>1023)return false;
    if(!okAnchors.has(anchor)){
      if(!isPlainObj(anchor))return false;
      const ak=Object.keys(anchor),aKind=dataProp(anchor,'kind');
      if(aKind==='asset'){
        if(ak.length!==1)return false;
      }else if(aKind==='judgment'){
        if(ak.length!==2)return false;
        const sel=dataProp(anchor,'selection');
        if(!isPlainObj(sel)||Object.keys(sel).length!==3)return false;
        if(!checkId(dataProp(sel,'asset_id'))||!checkId(dataProp(sel,'asset_version'))||!checkId(dataProp(sel,'judgment_id')))return false;
      }else return false;
      okAnchors.add(anchor);
    }
    if(!okTargets.has(target)){
      if(!isPlainObj(target))return false;
      const tk=Object.keys(target),tKind=dataProp(target,'kind'),tId=dataProp(target,'id');
      if(!REF_KINDS.has(tKind)||!checkId(tId))return false;
      if(tk.length===2){
        // kind + id only
      }else if(tk.length===3&&Object.hasOwn(target,'asset')){
        const asset=dataProp(target,'asset');
        if(!isPlainObj(asset)||Object.keys(asset).length!==3)return false;
        if(!checkId(dataProp(asset,'asset_id'))||!checkId(dataProp(asset,'asset_version'))||!checkId(dataProp(asset,'judgment_version')))return false;
      }else return false;
      okTargets.add(target);
    }
  }
  return true;
}
function encodeFrame(plain){
  const dictionary=[],byKey=new Map(),byScope=new Map(),records=[];
  for(const x of plain.records){
    C.validate('ExpansionTarget',x);
    let index=byScope.get(x.scope);
    if(index===undefined){const key=JSON.stringify(x.scope);index=byKey.get(key);if(index===undefined){index=dictionary.length;byKey.set(key,index);dictionary.push(x.scope);}byScope.set(x.scope,index);}
    records.push({anchor:x.anchor,target:x.target,scope_index:index});
  }
  const stored={section_id:plain.section_id,kind:'xref',scope_dictionary:dictionary,records};
  decodeFrame(stored,{verifyOnly:true});return stored;
}
function decodeFrame(stored,options){
  const validIds=options?.validIds??new Set();
  if(!fastCheckStoredXrefFrame(stored,validIds)){
    try{C.validate('ExperimentalStoredXrefFrame06',stored);}catch(e){if(C.isFailure(e)||C.failureInfo(e)?.code==='READ_INPUT_INVALID')C.need(false,'XREF_DICTIONARY_SHAPE');throw e;}
  }
  const unique=new Set(),verifyOnly=options?.verifyOnly===true,scopePool=verifyOnly?null:(options?.scopePool??null);
  const scopes=verifyOnly?null:new Array(stored.scope_dictionary.length);
  const newPoolEntries=scopePool?[]:null;
  for(let idx=0;idx<stored.scope_dictionary.length;idx++){
    const scope=stored.scope_dictionary[idx],key=JSON.stringify(scope);
    C.need(!unique.has(key),'XREF_DICTIONARY_DUPLICATE');unique.add(key);
    if(!verifyOnly){
      if(scopePool){
        const pooled=scopePool.get(key);
        if(pooled!==undefined)scopes[idx]=pooled;
        else{scopes[idx]=scope;newPoolEntries.push([key,scope]);}
      }else{
        scopes[idx]=scope;
      }
    }
  }
  const used=new Set(),records=verifyOnly?null:[],refCache=verifyOnly?null:new Map(),anchorCache=verifyOnly?null:new Map();let next=0;
  const internRef=r=>{
    if(Object.hasOwn(r,'asset'))return r;
    const k=r.kind+'\0'+r.id;
    let c=refCache.get(k);
    if(c===undefined){c=r;refCache.set(k,c);}
    return c;
  };
  const internAnchor=a=>{
    const k=a.kind==='asset'?'asset':(a.kind+'\0'+a.selection.asset_id+'\0'+a.selection.asset_version+'\0'+a.selection.judgment_id);
    let c=anchorCache.get(k);
    if(c===undefined){c=a;anchorCache.set(k,c);}
    return c;
  };
  for(const x of stored.records){
    const i=x.scope_index;C.need(i<stored.scope_dictionary.length,'XREF_DICTIONARY_REF');
    if(!used.has(i)){C.need(i===next,'XREF_DICTIONARY_ORDER');used.add(i);next++;}
    if(!verifyOnly)records.push({anchor:internAnchor(x.anchor),target:internRef(x.target),scope:scopes[i]});
  }
  C.need(used.size===stored.scope_dictionary.length,'XREF_DICTIONARY_UNUSED');
  if(verifyOnly)return null;
  const out=C.strict.freezeVerified({section_id:stored.section_id,kind:'xref',records});
  if(newPoolEntries)for(let i=0;i<newPoolEntries.length;i++)scopePool.set(newPoolEntries[i][0],newPoolEntries[i][1]);
  for(let i=0;i<records.length;i++)C.markFrozenTypeValid('ExpansionTarget',records[i]);
  return out;
}
module.exports={encodeFrame,decodeFrame};
