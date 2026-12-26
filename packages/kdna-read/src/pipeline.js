'use strict';
const {admitReadRequest}=require('./admission.js');
const {requests,hosts}=require('./brands.js');
const {inspect,handleFields,bodyFor,folded,anchorFor,projectionFailure}=require('./project.js');
const {handleRegistered,observe,scopeBody}=require('./host-gate.js');
const {states,rejectedEnvelope,finish}=require('./budget.js');
const {tuple,clone,freeze,jcs,correlation,result,transport,extractCatalogRoutingHints,setCatalogRoutingHints,extractAssetOverviewMetadata,setAssetOverviewMetadata,setSelectedExamples,extractSelectedExamplesFromIR}=require('./util.js');
const {deliverResult}=require('./delivery.js');
const {sameInstallation}=require('./installation.js');
const pendingHandles=new WeakMap(),preparedOmissions=new WeakMap();
let receiptSequence=0;
// The admitted view is immutable. Build per-request indices only when a deferred
// descriptor needs a handle; preserve Array.find's first match for duplicate keys.
function indexDeferredTargets(view,anchor){
  const anchorKey=jcs(anchor),expansions=new Map(),nodes=new Map();
  for(const target of view.expansion_targets){
    if(jcs(target.anchor)!==anchorKey)continue;
    const key=jcs(target.target);if(!expansions.has(key))expansions.set(key,target);
  }
  for(const node of view.ir.nodes){const key=jcs(node.target);if(!nodes.has(key))nodes.set(key,node);}
  return {expansions,nodes};
}
async function prepareRead(admit,input,candidate,controlProvider,host,protection=null){
  const admission=protection?.admission??admitReadRequest(candidate,controlProvider);
  if(admission.channel!=='admitted_request'){
    const {admitted_request,...rest}=admission;return freeze({channel:rest.channel,envelope:null,admission_rejection:rest.admission_rejection,control:rest.control,transport_failure:rest.transport_failure});
  }
  const admitted=admission.admitted_request,record=requests.get(admitted),state=states(),cor=correlation(record.request_id);let cause=null;
  const failure=code=>{cause=code;return finish(rejectedEnvelope(record,code,{...state}),record);};
  try{
    if(record.version_rejection)return freeze(failure(record.version_rejection));
    if(!sameInstallation())return freeze(failure('READ_CORE_CAPABILITY_UNAVAILABLE'));
    const core=await admit(input);
    if(protection)await protection.check("projection");
    if(core.status!=='accepted'){
      if(core.states){state.core=core.states.core;state.interpretation=core.states.interpretation;}
      // R2 has no catalog exemption for unknown critical semantics. Older
      // tuple behavior belongs to its historical packages, never this pipeline.
      return freeze(failure(core.status==='catalog_only'?'READ_UNSUPPORTED_CRITICAL':core.reason));
    }
    const snapshot=core.snapshot;
    const authenticated=require('@aikdna/kdna-core/read-boundary').inspectSnapshot(snapshot);
    if(authenticated){state.core='valid';state.interpretation='complete';}
    const prepared=inspect(admitted,snapshot);
    if(prepared.error)return freeze(failure(prepared.error));
    const {view,request}=prepared;
    if(protection)protection.context={request,snapshot,view};
    if(protection&&request.handle)protection.checkHandle(request.handle);
    state.core='valid';state.interpretation='complete';
    if(request.handle){if(!handleRegistered(host,request.handle))return freeze(failure('READ_HANDLE_UNTRUSTED'));const error=handleFields(request,view);if(error)return freeze(failure(error));}
    const first=await observe(host,request,snapshot,view);
    if(protection)await protection.check("host_observation");
    if(first.error){if(first.error==='READ_HOST_DENIED')state.read_permission='denied';return freeze(failure(first.error));}
    const unavailable=projectionFailure(request,view);if(unavailable)return freeze(failure(unavailable));
    let body=bodyFor(request,view,{mintHandles:true});if(!body)return freeze(failure('READ_PROJECTION_INVALID'));body=clone(body);
    if(!scopeBody(body,request,first.value,view))return freeze(failure('READ_SCOPE_DENIED'));
    const fresh=await observe(host,request,snapshot,view);
    if(protection)await protection.check("host_observation");
    if(fresh.error){if(fresh.error==='READ_HOST_DENIED')state.read_permission='denied';return freeze(failure(fresh.error));}
    if(!scopeBody(body,request,fresh.value,view))return freeze(failure('READ_SCOPE_DENIED'));
    // Folding runs last: a batch may only stand for identities the authorized scope
    // kept, and it must never merge what a scope decision removed.
    let authorizedOmissions=null;
    const context=fresh.value,hostState=fresh.state;
    state.read_permission='allowed';state.confirmation=body.content.provenance.confirmation;
    const handles=[],anchor=anchorFor(request);let deferredIndex=null;
    for(const descriptor of body.content.asset_index){
      if(descriptor.body_delivery==='inline')continue;
      if(!deferredIndex)deferredIndex=indexDeferredTargets(view,anchor);
      const targetKey=jcs(descriptor.target),target=deferredIndex.expansions.get(targetKey);
      if(!target||target.scope.some(x=>!context.scope.includes(x)))return freeze(failure('READ_SCOPE_DENIED'));
      const handle={handle_id:'handle:'+view.snapshot_id+':'+(++receiptSequence),asset_id:view.asset.asset_id,asset_version:view.asset.asset_version,A:view.digests.A.observed,C:view.digests.C.observed,snapshot_id:view.snapshot_id,core_version:tuple.core,ir_version:tuple.ir,read_version:tuple.read,anchor,target:target.target,scope:target.scope,issued_at:context.current_ms,expires_at:Math.min(context.expires_at,context.current_ms+3600000),host_id:context.host_id,host_epoch:context.host_epoch};
      handles.push(handle);descriptor.handle_id=handle.handle_id;
      const targetNode=deferredIndex.nodes.get(targetKey);
      for(const omission of body.omissions)if(omission.target===targetNode?.id){omission.expandable=true;omission.handle_id=handle.handle_id;omission.reason='not_requested';}
    }
    body.content.expansion_handles=handles;
    authorizedOmissions=protection?clone(body.omissions):null;
    body=folded(body);
    if(view.ir&&(request.mode==='catalog'||request.mode==='whole_asset'||request.mode==='exact_selection')){
      if(request.mode==='catalog'){
        const routingHints=extractCatalogRoutingHints({ir:view.ir,catalog:body.content.catalog});
        if(Object.keys(routingHints).length)setCatalogRoutingHints(body.content,freeze(routingHints));
      }
      const overviewMeta=extractAssetOverviewMetadata({ir:view.ir,asset_index:view.ir.asset_index});
      if(Object.keys(overviewMeta).length)setAssetOverviewMetadata(body.content,freeze(overviewMeta));
      if(request.mode==='exact_selection'){
        const selIds=new Set(request.selection?.judgment_ids??[]);
        if(typeof request.selection?.judgment_id==='string')selIds.add(request.selection.judgment_id);
        const selExamples=extractSelectedExamplesFromIR(view.ir,selIds);
        if(selExamples.length)setSelectedExamples(body.content,freeze(selExamples));
      }
    }
    const envelope={contract:tuple.read,request_id:record.request_id,status:'ready',tuple:body.tuple,asset:body.asset,snapshot_id:body.snapshot_id,digests:body.digests,content:body.content,states:state,diagnostics:body.diagnostics,omissions:body.omissions,assessment:body.assessment,receipt:{receipt_id:'receipt:'+view.snapshot_id+':'+(++receiptSequence),request_id:record.request_id,snapshot_id:view.snapshot_id,host_id:context.host_id,host_epoch:context.host_epoch,decision_id:context.decision_id,disclosed_at:context.current_ms,delivery:'delivered'},budget:{limit_bytes:record.budget_bytes,required_bytes:'0000000000000000',actual_bytes:'0000000000000000'}};
    const finished=finish(envelope,record);cause=finished.envelope?.diagnostics[0]?.code??finished.control?.semantic_cause??null;
    if(finished.channel==='read_envelope'&&finished.envelope.status==='ready'){
      pendingHandles.set(finished,{hostState,handles});
      if(protection)preparedOmissions.set(finished,{omissions:authorizedOmissions,view});
    }
    return freeze(finished);
  }catch(error){if(protection?.failure)throw error;return freeze(transport(cause,cor));}
}
async function runRead(admit,input,candidate,controlProvider,host){
 const prepared=await prepareRead(admit,input,candidate,controlProvider,host);
 const id=prepared.envelope?.request_id??prepared.admission_rejection?.correlation.request_id??prepared.control?.correlation.request_id??prepared.transport_failure?.correlation.request_id??null;
 const delivered=await deliverResult(prepared,id,hosts.get(host)?.deliver);
 if(delivered===prepared)registerPreparedHandles(prepared);
 discardPreparedHandles(prepared);
 return delivered;
}
function registerPreparedHandles(prepared){
 if(pendingHandles.has(prepared)){
  const {hostState,handles}=pendingHandles.get(prepared);
  // A long-lived host keeps one registry across reads. Expired handles are still rejected by the
  // host gate (expiry is checked by timestamp, not by presence), but they would otherwise accumulate
  // without bound in a long session. Drop the ones that can no longer be used before registering the
  // new ones, so a host's live registry is bounded by its unexpired handles.
  const current_ms=prepared.envelope?.receipt?.disclosed_at;
  if(typeof current_ms==='number')for(const [handle_id,registered] of hostState.handles)if(current_ms>=registered.expires_at)hostState.handles.delete(handle_id);
  for(const handle of handles)hostState.handles.set(handle.handle_id,freeze(clone(handle)));
 }

}
// The private ledger contains only targets retained by both preparation scope
// observations. A folded count cannot recover those identities at commit time.
function preparedScopeMatches(prepared,request,context){
 if(!preparedOmissions.has(prepared))return false;
 const body=clone(prepared.envelope);
 const preparedScope=preparedOmissions.get(prepared);
 body.omissions=clone(preparedScope.omissions);
 if(!scopeBody(body,request,context,preparedScope.view))return false;
 return jcs(folded(body))===jcs(prepared.envelope);
}
function discardPreparedHandles(prepared){pendingHandles.delete(prepared);preparedOmissions.delete(prepared);}
module.exports={runRead,prepareRead,registerPreparedHandles,discardPreparedHandles,preparedScopeMatches};
