'use strict';
const C=require('./section-common.js');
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
  try{C.validate('ExperimentalStoredXrefFrame06',stored);}catch(e){if(C.isFailure(e)||C.failureInfo(e)?.code==='READ_INPUT_INVALID')C.need(false,'XREF_DICTIONARY_SHAPE');throw e;}
  const unique=new Set();
  for(const scope of stored.scope_dictionary){const key=JSON.stringify(scope);C.need(!unique.has(key),'XREF_DICTIONARY_DUPLICATE');unique.add(key);}
  const used=new Set(),verifyOnly=options?.verifyOnly===true,records=verifyOnly?null:[],refCache=verifyOnly?null:new Map();let next=0;
  const internRef=r=>{
    if(Object.hasOwn(r,'asset'))return r;
    const k=r.kind+'\0'+r.id;
    let c=refCache.get(k);
    if(c===undefined){c=r;refCache.set(k,c);}
    return c;
  };
  for(const x of stored.records){
    const i=x.scope_index;C.need(i<stored.scope_dictionary.length,'XREF_DICTIONARY_REF');
    if(!used.has(i)){C.need(i===next,'XREF_DICTIONARY_ORDER');used.add(i);next++;}
    if(!verifyOnly)records.push({anchor:internRef(x.anchor),target:internRef(x.target),scope:stored.scope_dictionary[i]});
  }
  C.need(used.size===stored.scope_dictionary.length,'XREF_DICTIONARY_UNUSED');
  return verifyOnly?null:C.strict.freezeVerified({section_id:stored.section_id,kind:'xref',records});
}
module.exports={encodeFrame,decodeFrame};
