'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const F=require('../../../conformance/public-contract/test/r2-fixtures.cjs');
const runtime=process.env.KDNA_PUBLIC_RUNTIME??path.resolve(__dirname,'../../..'),{req,coreDir}=F.runtime(runtime);
const {admitBrowser}=req('@aikdna/kdna-core/browser'),{inspectSnapshot}=req('@aikdna/kdna-core/read-boundary');
const {readBrowser}=req('@aikdna/kdna-read/browser'),embedding=req('@aikdna/kdna-read/embedding');
const {compactReadResult, COMPACT_READ_CONTRACT, projectAssetOverview, OVERVIEW_READ_CONTRACT, REALITY_FIRST_PREAMBLE}=req('@aikdna/kdna-read/compact-view');
const modelView=require('../src/model-view.js');
const {projectModelView,MODEL_VIEW_CONTRACT,PIPELINE_ENVELOPE_KEYS,RETAINED_ENVELOPE_KEYS,CONTENT_KEYS,BODY_KEYS,AUDIT_KEYS}=modelView;
const tuple=require(path.join(coreDir,'src/public-contract/generated-contract.json')).versionTuple;
const control=embedding.createTrustedReadControlProvider(()=>({admission_response_limit_bytes:1000000}));
function prepared(name='simple',edit=()=>{}){
  const asset=F.asset(tuple,name);edit(asset);
  const bytes=F.encode(asset,req,{deflate:true});return {asset,bytes,admitted:admitBrowser(bytes)};
}
// One trusted host per read, counting its observations so a test can prove the
// projection performs no read of its own.
function countingHost(){
  let calls=0;
  const provider=embedding.createTrustedHostReadProvider({observe:({request,snapshot})=>{
    calls++;const view=inspectSnapshot(snapshot);
    return {host_id:'host:model-view',host_epoch:'epoch:1',decision_id:'decision:'+calls,request_id:request.request_id,snapshot_id:view.snapshot_id,A:view.digests.A.observed,C:view.digests.C.observed,scope:view.ir.nodes.map(n=>n.id),issued_at:900,expires_at:1900,current_ms:1000,decision:'allow',policy_id:'policy:test'};
  }});
  return {provider,calls:()=>calls};
}
function request(asset,mode='whole_asset',id=asset.payload.judgments[0].id){return F.candidate(tuple,asset,mode,id,8000000);}
async function readFull(name,mode,edit){
  const {asset,admitted}=prepared(name,edit);
  assert.equal(admitted.status,'accepted',JSON.stringify(admitted));
  const host=countingHost();
  const result=await readBrowser(admitted.snapshot,request(asset,mode),control,host.provider);
  assert.equal(result.channel,'read_envelope',JSON.stringify(result));
  assert.equal(result.envelope.status,'ready',JSON.stringify(result));
  return {result,host};
}
test('compact model view keeps supplied authored constraints, deduplicates local mirrors, and respects a UTF-8 budget', async () => {
  const { result, host } = await readFull('complex', 'exact_selection', ({ payload }) => {
    const judgment = payload.judgments[0];
    const applies_to = { kind: 'judgments', judgment_refs: [judgment.id] };
    judgment.boundaries = { state: 'provided', value: [{ id: 'confirmed-only', effect: 'limit', statement: '先核实记录。', declared_by: judgment.subject.actor_ids[0], applies_to, exception_refs: ['urgent'] }] };
    const replacement = { id: 'reversible-only', effect: 'limit', statement: '仅采取可撤销的措施。', declared_by: judgment.subject.actor_ids[0], applies_to, exception_refs: [] };
    judgment.exceptions = { state: 'provided', value: [{ id: 'urgent', statement: '先采取可撤销的措施。', boundary_ref: 'confirmed-only', applies_to, when: { kind: 'condition', id: 'needs-urgent-action' }, effect: { kind: 'replace_limit', replacement } }] };
    payload.conditions.push({ id: 'needs-urgent-action', owner_ref: { kind: 'judgment', id: judgment.id }, expression: { kind: 'interpreted', statement: '必须立即行动。' } });
  });
  const calls = host.calls();
  const view = projectModelView(result, { mode: 'exact_selection' });
  const compact = compactReadResult(view);
  assert.equal(compact.compact, COMPACT_READ_CONTRACT);
  assert.deepEqual(compact.attested, view.fingerprint.attested);
  assert.deepEqual(compact.judgments.map(row => row.id), [view.content.selected.judgment_id]);
  assert.equal(compact.judgments[0].body.core_expression.statement, view.content.closure.find(row => row.role === 'judgment').value.core_expression.statement);
  // Embedded judgment boundaries, exceptions, and conditional replace_limit replacements
  // stay inside judgments[].body without duplicating into local_restrictions or asset declarations.
  assert.equal(compact.judgments[0].body.boundaries.value[0].id, 'confirmed-only');
  assert.equal(compact.judgments[0].body.exceptions.value[0].id, 'urgent');
  assert.equal(compact.judgments[0].body.exceptions.value[0].effect.replacement.id, 'reversible-only');
  assert.equal(compact.local_restrictions, undefined);
  assert.ok(!compact.declarations?.boundaries?.value?.some(row => row.id === 'reversible-only'));
  assert.ok(compact.declarations?.conditions?.some(row => row.id === 'needs-urgent-action'));
  // Lightweight orientation & trust metadata are surfaced directly.
  assert.equal(typeof compact.asset.asset_uid, 'string');
  assert.equal(typeof compact.asset.summary, 'string');
  assert.equal(compact.trust?.action_authorization, 'not_evaluated');
  assert.equal(compact.judgments[0].body.id, undefined);
  assert.equal(compact.judgments[0].body.focus, undefined);
  assert.ok(Buffer.byteLength(JSON.stringify(compact)) < Buffer.byteLength(JSON.stringify(view)));
  const requiredBytes = Buffer.byteLength(JSON.stringify(compact));
  assert.deepEqual(compactReadResult(view, { maxBytes: requiredBytes }), compact);
  assert.throws(() => compactReadResult(view, { maxBytes: requiredBytes - 1 }), { code: 'READ_BUDGET_INSUFFICIENT', requiredBytes });
  assert.equal(host.calls(), calls);
});

test('compact view preserves source associations and leaves a rejection intact', async () => {
  const { result } = await readFull('simple', 'exact_selection', ({ payload }) => {
    payload.sources.push({ id: 'statement-source', identity: 'Recorded author interview.' });
    payload.source_uses.push({ id: 'statement-source-use', role: 'support', source_ref: 'statement-source', target_kind: 'judgment', target_ref: payload.judgments[0].id });
  });
  const view = projectModelView(result, { mode: 'exact_selection' });
  const compact = compactReadResult(view);
  const sourceUses = view.content.closure.filter(row => row.role === 'source_use').map(row => row.value);
  assert.ok(sourceUses.length > 0);
  assert.deepEqual(compact.source_uses, sourceUses);
  assert.ok(compact.sources.length > 0);
  const failure = { channel: 'no_body_control', control: { code: 'READ_SCOPE_DENIED' } };
  assert.strictEqual(compactReadResult(failure, { maxBytes: 0 }), failure);
});
function thaw(value){return JSON.parse(JSON.stringify(value));}
// The sections/retained reader the native CLI consumes emits the same envelope
// with two extra contract fields, and answers a catalog read with
// catalog_only. Both are shape transforms of a real result here.
function asRetained(result,{mode='whole_asset',status=result.envelope.status}={}){
  const copy=thaw(result);
  copy.envelope.mode=mode;
  copy.envelope.verification={ir_digest:{digest:'sha256:'+'0'.repeat(64)}};
  copy.envelope.status=status;
  return copy;
}

test('the body view keeps every author field and removes only the index and the handles',async()=>{
  for(const [contract,mode] of [['pipeline','whole_asset'],['pipeline','exact_selection'],['retained','whole_asset'],['retained','exact_selection']])
    for(const name of ['simple','complex']){
      const {result:original}=await readFull(name,mode);
      const result=contract==='retained'?asRetained(original,{mode}):original;
      const body=projectModelView(result,{mode});
      assert.equal(body.view_contract,MODEL_VIEW_CONTRACT);
      assert.equal(body.view,'body');
      assert.equal(body.status,'ready');
      const carried=BODY_KEYS.filter(k=>Object.hasOwn(result.envelope.content,k));
      const actualKeys=Object.keys(body.content).filter(k=>k!=='deferred_summary').sort();
      assert.deepEqual(actualKeys,[...carried].sort());
      for(const key of carried){
        // The 0.2.0 exact_selection body closes relationship entries into
        // references and folds non-selected members; those two keys are pinned
        // by the reduction tests below instead of this equality.
        if(mode==='exact_selection'&&(key==='closure'||key==='references'))continue;
        assert.deepEqual(body.content[key],result.envelope.content[key],`${contract}/${name}/${mode}/${key}`);
      }
      const reducedTargets=new Set((body.content.closure??[]).filter(e=>e.state==='reduced').map(e=>JSON.stringify(e.target)));
      const hasDeferred=(result.envelope.content.asset_index??[]).some(d=>d.body_delivery==='deferred'&&!reducedTargets.has(JSON.stringify(d.target)));
      assert.equal(Object.hasOwn(body.content,'deferred_summary'),hasDeferred,`${contract}/${name}/${mode}/deferred_summary`);
      for(const key of AUDIT_KEYS)assert.equal(Object.hasOwn(body.content,key),false,`${contract}/${name}/${mode}/${key}`);
      const surfaced=['content','status','asset','snapshot_id','request_id'];
      for(const key of (contract==='retained'?RETAINED_ENVELOPE_KEYS:PIPELINE_ENVELOPE_KEYS))
        if(!surfaced.includes(key))assert.equal(Object.hasOwn(body,key),false,`${contract}/${name}/${mode}/${key}`);
    }
});
test('every field of the full result is projected or named as omitted, and nothing else is claimed',async()=>{
  for(const contract of ['pipeline','retained']){
    const {result:original}=await readFull('complex','whole_asset');
    const result=contract==='retained'?asRetained(original):original;
    const variant=contract==='retained'?RETAINED_ENVELOPE_KEYS:PIPELINE_ENVELOPE_KEYS;
    const body=projectModelView(result,{mode:'whole_asset'});
    const surfaced=['content','status','asset','snapshot_id','request_id'];
    for(const key of variant){
      const where=surfaced.includes(key)?'surfaced':'fingerprint.omitted.envelope';
      assert.ok(where==='surfaced'||body.fingerprint.omitted.envelope.includes(key),`envelope field silently dropped: ${contract}/${key}`);
    }
    const carried=Object.keys(result.envelope.content);
    for(const key of carried)
      assert.ok(Object.hasOwn(body.content,key)||body.fingerprint.omitted.content.includes(key),`content field silently dropped: ${contract}/${key}`);
    for(const key of body.fingerprint.omitted.envelope)assert.ok(variant.includes(key),`omitted list invents an envelope field: ${contract}/${key}`);
    for(const key of body.fingerprint.omitted.content)assert.ok(AUDIT_KEYS.includes(key),`omitted list invents a content field: ${contract}/${key}`);
    assert.deepEqual(body.fingerprint.omitted.content,AUDIT_KEYS.filter(k=>carried.includes(k)));
    for(const key of CONTENT_KEYS)if(!carried.includes(key))assert.equal(body.fingerprint.omitted.content.includes(key),false,`a key the answer never carried cannot be named as omitted: ${key}`);
    assert.equal(body.fingerprint.recovery.view,'full');
    assert.equal(body.fingerprint.recovery.mode,'whole_asset');
    // The fingerprint restates identity the reader attested rather than hashing it here.
    assert.equal(body.fingerprint.request_id,result.envelope.request_id);
    assert.equal(body.fingerprint.snapshot_id,result.envelope.snapshot_id);
    assert.deepEqual(body.fingerprint.asset,result.envelope.asset);
    assert.deepEqual(body.fingerprint.attested,{
      A:result.envelope.digests.A.observed,
      C:result.envelope.digests.C.observed,
      E:result.envelope.digests.E.observed,
    });
    assert.equal(Object.hasOwn(body.fingerprint,'result_digest'),false,'no self-computed digest');
  }
});
test('a catalog answer is a body too, and the full view is one call away',async()=>{
  const {result}=await readFull('complex','exact_selection');
  // A catalog answer carries the catalog and the index and no judgment body, so
  // the projection must narrow to what the answer actually holds.
  const catalogOnly=asRetained(result,{mode:'catalog',status:'catalog_only'});
  catalogOnly.envelope.content={catalog:thaw(result.envelope.content.catalog),asset_index:thaw(result.envelope.content.asset_index)};
  const body=projectModelView(catalogOnly,{mode:'catalog'});
  assert.equal(body.view,'body');
  assert.equal(body.status,'catalog_only');
  assert.deepEqual(Object.keys(body.content).sort(),['catalog','catalog_overview']);
  assert.equal(body.content.catalog_overview.title,body.content.catalog_overview.display_name);
  assert.equal(body.content.catalog_overview.version,catalogOnly.envelope.asset.asset_version);
  assert.equal(typeof body.content.catalog_overview.deferred_counts.examples,'number');
  assert.deepEqual(body.fingerprint.omitted.content,['asset_index']);
  assert.deepEqual(body.content.catalog,result.envelope.content.catalog);
  // The same narrowing holds for the exact pipeline, whose catalog answer carries
  // the same two keys.
  const pipelineCatalog=thaw(result);
  pipelineCatalog.envelope.content={catalog:thaw(result.envelope.content.catalog),asset_index:thaw(result.envelope.content.asset_index)};
  assert.deepEqual(Object.keys(projectModelView(pipelineCatalog,{mode:'catalog'}).content).sort(),['catalog','catalog_overview']);
  const full=projectModelView(result,{view:'full'});
  assert.equal(full,result,'the full view must not copy, reshape or drop anything');
  assert.ok(Array.isArray(full.envelope.content.asset_index));
  assert.ok(Array.isArray(full.envelope.content.expansion_handles));
  assert.deepEqual(projectModelView(full,{mode:'exact_selection'}),projectModelView(result,{mode:'exact_selection'}));
});
test('the projection reads nothing: no further host observation, no mutation of the result',async()=>{
  const {result,host}=await readFull('complex','whole_asset');
  const before=thaw(result),callsBefore=host.calls();
  const first=projectModelView(result,{mode:'whole_asset'}),second=projectModelView(result,{mode:'whole_asset'});
  assert.equal(host.calls(),callsBefore,'the projection must not observe the host again');
  assert.ok(Object.isFrozen(result));
  assert.deepEqual(thaw(result),before,'the projection must not mutate its input');
  assert.deepEqual(first,second,'the projection must be deterministic');
});
test('an unrecognised shape is refused instead of silently projected',async()=>{
  const {result}=await readFull('simple','whole_asset');
  const refusal=(candidate,label)=>assert.throws(()=>projectModelView(candidate,{mode:'whole_asset'}),error=>error.code==='READ_MODEL_VIEW_UNAVAILABLE',label);
  const extraEnvelope=thaw(result);extraEnvelope.envelope.future_field='x';refusal(extraEnvelope,'an extra envelope field must refuse');
  const missingEnvelope=thaw(result);delete missingEnvelope.envelope.receipt;refusal(missingEnvelope,'a missing envelope field must refuse');
  const extraContent=thaw(result);extraContent.envelope.content.future_field=[];refusal(extraContent,'an extra content field must refuse');
  const notAnObject=thaw(result);notAnObject.envelope.content=[];refusal(notAnObject,'content that is not an object must refuse');
  const bothShapes=thaw(result);bothShapes.envelope.mode='whole_asset';refusal(bothShapes,'a mixture of both envelope shapes must refuse');
  // A subset of known content keys is legitimate: it is what a mode carries.
  const narrowed=thaw(result);narrowed.envelope.content={catalog:narrowed.envelope.content.catalog};
  assert.deepEqual(Object.keys(projectModelView(narrowed,{mode:'catalog'}).content),['catalog']);
  assert.throws(()=>projectModelView(result,{view:'summary'}),error=>error.code==='READ_MODEL_VIEW_UNAVAILABLE','an unknown view name must refuse');
});
test('a result that is not a projectable read envelope reaches the caller unchanged',()=>{
  for(const value of [
    {channel:'read_envelope',envelope:{status:'rejected',diagnostics:[{code:'READ_SELECTION_UNKNOWN'}]}},
    {channel:'read_envelope',envelope:null},
    {channel:'read_no_body_control',envelope:null},
    {channel:'read_transport_failure',transport_failure:{code:'READ_TRANSPORT_FAILURE'}},
    {channel:'admission_rejection',admission_rejection:{reason:'unknown'}},
  ]){
    assert.equal(projectModelView(value,{mode:'whole_asset'}),value,JSON.stringify(value.channel));
    assert.equal(projectModelView(value,{view:'full'}),value,JSON.stringify(value.channel));
  }
});
// ----- 0.2.0 reduction: selection members fold behind their own handles -----
const ATTACHED=['method_component','result_contract','result'];
function selectedIdSet(selected){
  const ids=new Set(selected?.judgment_ids??[]);
  if(typeof selected?.judgment_id==='string')ids.add(selected.judgment_id);
  return ids;
}
// Two authored relations bring qB (support upstream) and qC (conflict side)
// into qA's mandatory closure, so the selection has non-selected members.
function addMemberGraph(asset){
  asset.payload.relationships.push(
    {id:'rel-support-qb',kind:{term:'support'},direction:'directed',
     participants:[{judgment_ref:'qB',role:{term:'supporter'}},{judgment_ref:'qA',role:{term:'claim'}}],
     operator:{term:'supports'},effect:{term:'offers_support'},
     statement:'合成测试关系：qB 支撑 qA。'},
    {id:'rel-conflict-qc',kind:{term:'conflict'},direction:'undirected',
     participants:[{judgment_ref:'qA',role:{term:'side_a'}},{judgment_ref:'qC',role:{term:'side_b'}}],
     operator:{term:'conflicts_with'},effect:{term:'preserves_disagreement'},
     statement:'合成测试关系：qA 与 qC 相抵。'});
}
async function readMembers({retainedShape=false,edit=addMemberGraph}={}){
  const {asset,admitted}=prepared('complex',edit);
  assert.equal(admitted.status,'accepted',JSON.stringify(admitted));
  const host=countingHost();
  const result=await readBrowser(admitted.snapshot,request(asset,'exact_selection','qA'),control,host.provider);
  assert.equal(result.channel,'read_envelope',JSON.stringify(result));
  assert.equal(result.envelope.status,'ready',JSON.stringify(result));
  return {asset,admitted,host,result:retainedShape?asRetained(result,{mode:'exact_selection'}):result};
}
function sameTarget(left,right){return JSON.stringify(left)===JSON.stringify(right);}
test('an exact_selection body reduces non-selected members and names their recovery',async()=>{
  for(const retainedShape of [false,true]){
    const {result}=await readMembers({retainedShape});
    const v0=thaw(result.envelope.content);
    const body=projectModelView(result,{mode:'exact_selection'});
    assert.equal(body.view_contract,'kdna.read.model-view/0.2.0');
    const selected=selectedIdSet(v0.selected);
    assert.deepEqual([...selected],['qA']);
    const memberIds=v0.closure.filter(e=>e.role==='judgment'&&!selected.has(e.target.id)).map(e=>e.target.id);
    assert.deepEqual(memberIds,['qB','qC'],`members (retained=${retainedShape})`);
    const selEntry=v0.closure.find(e=>e.role==='judgment'&&selected.has(e.target.id));
    assert.deepEqual(body.content.closure.find(e=>e.id===selEntry.id),selEntry,'the selection keeps its full body');
    const reduced=body.content.closure.filter(e=>e.state==='reduced');
    assert.equal(reduced.length,2);
    for(const entry of reduced){
      assert.equal(entry.body_delivery,'deferred');
      assert.equal(typeof entry.handle_id,'string');
      const fullEntry=v0.closure.find(e=>e.id===entry.id);
      const expectedKeys=['core_expression','focus','id','markers'];
      for(const constraint of ['scope','boundaries','exceptions','misuse'])
        if(Object.hasOwn(fullEntry.value,constraint))expectedKeys.push(constraint);
      assert.deepEqual(Object.keys(entry.value).sort(),expectedKeys.sort());
      for(const constraint of ['scope','boundaries','exceptions','misuse'])
        if(Object.hasOwn(fullEntry.value,constraint))
          assert.deepEqual(entry.value[constraint],fullEntry.value[constraint],`closure ${entry.target.id} preserves ${constraint}`);
      for(const foldedField of ['method','result_contract','result','formation_rule','reason_refs','material_refs'])
        assert.equal(Object.hasOwn(entry.value,foldedField),false,`closure ${entry.target.id} folds ${foldedField}`);
      assert.deepEqual(Object.keys(entry.value.markers).sort(),['answer_kind','boundaries','exceptions','form','method_term','undecided']);
      const descriptor=v0.asset_index.find(d=>sameTarget(d.target,entry.target));
      assert.ok(descriptor&&descriptor.body_delivery==='deferred'&&descriptor.handle_id===entry.handle_id,'the reduced entry names the issued handle');
    }
    const memberSet=new Set(memberIds);
    const attachedIds=v0.closure.filter(e=>ATTACHED.includes(e.role)&&memberSet.has(e.owner_judgment_id)).map(e=>e.id);
    assert.ok(attachedIds.length>0,'the fixture members own attached entries');
    assert.ok(!body.content.closure.some(e=>attachedIds.includes(e.id)),'attached entries leave with their member');
    for(const entry of body.content.closure.filter(e=>e.role==='relationship')){
      assert.equal(Object.hasOwn(entry,'value'),false,'relationship entries carry no second body');
      assert.ok(body.content.relationships.some(r=>r.id===entry.value_ref),'the reference names a carried relation');
    }
    assert.ok(!body.content.references.some(r=>attachedIds.includes(r.source_node)||attachedIds.includes(r.target_node)),'edges to folded nodes are gone');
    for(const row of body.content.references)
      assert.ok(v0.references.some(x=>x.id===row.id),'every kept edge was in the full answer');
    for(const key of BODY_KEYS)
      if(key!=='closure'&&key!=='references')assert.deepEqual(body.content[key],v0[key],`${key} (retained=${retainedShape})`);
  }
});
test('every reduced member expands back; body plus expansions equals the full answer',async()=>{
  const {asset,admitted,host,result}=await readMembers();
  const v0=thaw(result.envelope.content);
  const body=projectModelView(result,{mode:'exact_selection'});
  const replies=new Map();
  for(const entry of body.content.closure.filter(e=>e.state==='reduced')){
    const handle=v0.expansion_handles.find(h=>h.handle_id===entry.handle_id);
    assert.ok(handle,'the reduced entry names a handle the reader issued');
    // The handle's anchor is the original selection, so the expand request carries it back.
    const expandRequest={...F.candidate(tuple,asset,'whole_asset','x',8000000),mode:'expand',selection:v0.selected,handle};
    const reply=await readBrowser(admitted.snapshot,expandRequest,control,host.provider);
    assert.equal(reply.envelope.status,'ready',JSON.stringify(reply));
    replies.set(entry.handle_id,thaw(reply.envelope.content));
  }
  const byId=new Map();
  for(const entry of body.content.closure){
    if(entry.role==='relationship'){
      const {value_ref,...rest}=entry;
      const value=body.content.relationships.find(r=>r.id===value_ref);
      assert.ok(value,`the relation body is carried once: ${value_ref}`);
      byId.set(entry.id,{...rest,value});
      continue;
    }
    if(entry.state!=='reduced'){byId.set(entry.id,entry);continue;}
    const reply=replies.get(entry.handle_id);
    const member=reply.closure.find(e=>e.id===entry.id);
    assert.ok(member,`the expansion returns the member entry: ${entry.id}`);
    byId.set(entry.id,member);
    for(const attached of reply.closure.filter(e=>ATTACHED.includes(e.role)&&e.owner_judgment_id===entry.target.id))
      byId.set(attached.id,attached);
  }
  const rebuilt=v0.closure.map(e=>byId.get(e.id));
  assert.ok(rebuilt.every(Boolean),'every full-closure entry is rebuilt');
  assert.deepEqual(rebuilt,v0.closure,'the rebuilt closure equals the full answer entry by entry');
  const bodyRefIds=body.content.references.map(r=>r.id),v0RefIds=v0.references.map(r=>r.id);
  let cursor=0;
  for(const id of bodyRefIds){cursor=v0RefIds.indexOf(id,cursor);assert.ok(cursor>=0,'body edges keep the full answer order');cursor++;}
  const recovered=new Map(body.content.references.map(r=>[r.id,r]));
  for(const reply of replies.values())for(const row of reply.references)recovered.set(row.id,row);
  assert.deepEqual(v0.references.map(r=>recovered.get(r.id)),v0.references,'every full edge is recovered from the body or an expansion');
});
test('the markers keep condition, exception and undecided meaning visible',async()=>{
  const {result}=await readMembers({edit:asset=>{
    addMemberGraph(asset);
    const qb=asset.payload.judgments.find(j=>j.id==='qB');
    qb.answer_kind='other';
    qb.answer_other={name:'合成未决',definition:'合成测试：作者尚未决定这一问题。',exclusion_reason:'未决而非领域外。'};
    qb.boundaries={state:'provided',value:[{id:'b-qb',effect:'limit',statement:'合成测试边界。',declared_by:qb.subject.actor_ids[0],applies_to:{kind:'judgments',judgment_refs:['qB']},exception_refs:[]}]};
  }});
  const body=projectModelView(result,{mode:'exact_selection'});
  const qb=body.content.closure.find(e=>e.target.id==='qB');
  assert.equal(qb.state,'reduced');
  assert.equal(qb.value.markers.undecided,true);
  assert.equal(qb.value.markers.answer_kind,'other');
  assert.equal(qb.value.markers.boundaries,'provided');
  const qc=body.content.closure.find(e=>e.target.id==='qC');
  assert.equal(qc.value.markers.undecided,false);
  assert.equal(qc.value.markers.boundaries,'none');
});
test('the full surface prints without the reduction machinery this version added',async()=>{
  const {result}=await readMembers();
  const raw=thaw(result);
  const full=thaw(projectModelView(result,{view:'full',mode:'exact_selection'}));
  const memberHandles=new Set(
    raw.envelope.content.asset_index
      .filter(d=>d.target.kind==='judgment'&&!selectedIdSet(raw.envelope.content.selected).has(d.target.id))
      .map(d=>d.handle_id).filter(Boolean));
  assert.equal(memberHandles.size,2,'the fixture issues one handle per folded member');
  // The machinery leaves: handles and their descriptor references are gone and
  // the members print inline again, because this surface carries their bodies.
  assert.deepEqual(full.envelope.content.expansion_handles.map(h=>h.handle_id).filter(id=>memberHandles.has(id)),[]);
  for(const descriptor of full.envelope.content.asset_index){
    if(descriptor.target.kind!=='judgment')continue;
    if(!selectedIdSet(raw.envelope.content.selected).has(descriptor.target.id)){
      assert.equal(Object.hasOwn(descriptor,'handle_id'),false);
      assert.equal(descriptor.body_delivery,'inline');
    }
  }
  // Everything an author wrote is identical; only the machinery differs.
  const rawIndex=raw.envelope.content.asset_index.map(d=>{
    if(!memberHandles.has(d.handle_id))return d;
    const {handle_id,...rest}=d;return {...rest,body_delivery:'inline'};
  });
  assert.deepEqual(full.envelope.content.asset_index,rawIndex);
  assert.deepEqual(full.envelope.content.closure,raw.envelope.content.closure);
  assert.deepEqual(full.envelope.content.references,raw.envelope.content.references);
  assert.deepEqual(full.envelope.content.relationships,raw.envelope.content.relationships);
  assert.deepEqual(
    full.envelope.content.expansion_handles,
    raw.envelope.content.expansion_handles.filter(h=>!memberHandles.has(h.handle_id)));
  // Other modes keep the verbatim pass-through.
  const whole=await readFull('complex','whole_asset');
  assert.equal(projectModelView(whole.result,{view:'full'}),whole.result);
});
test('a consumer that pins the previous model-view contract is refused with guidance',async()=>{
  const {result}=await readMembers();
  assert.throws(
    ()=>projectModelView(result,{mode:'exact_selection',accept:'kdna.read.model-view/0.1.0'}),
    error=>error.code==='READ_MODEL_VIEW_UNSUPPORTED_VERSION'&&error.guidance?.requires==='kdna.read.model-view/0.2.0',
    'the previous contract must be refused explicitly');
  assert.equal(
    projectModelView(result,{mode:'exact_selection',accept:'kdna.read.model-view/0.2.0'}).view_contract,
    'kdna.read.model-view/0.2.0');
});
test('a mixture of reduced and inline members is refused, not half-projected',async()=>{
  const {result}=await readMembers();
  const mixed=thaw(result);
  mixed.envelope.content.asset_index=mixed.envelope.content.asset_index.filter(
    d=>!(d.target.kind==='judgment'&&d.target.id==='qC'));
  assert.throws(()=>projectModelView(mixed,{mode:'exact_selection'}),error=>error.code==='READ_MODEL_VIEW_UNAVAILABLE');
});
test('real 0.6 retained-sections-browser exact_selection issues reducibleMember handles and expands identically to retained-sections-node',async()=>{
  const crypto=require('node:crypto');
  const migration=req('@aikdna/kdna-core/source-migration-node');
  const bn=req('@aikdna/kdna-core/sections-bytes-node');
  const bb=req('@aikdna/kdna-core/sections-bytes-browser');
  const rnCore=req('@aikdna/kdna-core/retained-sections-node');
  const rbCore=req('@aikdna/kdna-core/retained-sections-browser');
  const rnRead=req('@aikdna/kdna-read/retained-sections-node');
  const rbRead=req('@aikdna/kdna-read/retained-sections-browser');
  const nativeTuple=require(path.join(coreDir,'src/public-contract/sections/contract.json')).module.versionTuple;
  const {asset,bytes}=prepared('complex',addMemberGraph);
  const expectedA='sha256:'+crypto.createHash('sha256').update(bytes).digest('hex');
  const migReq=migration.admitSourceMigrationRequest({
    request_id:'mig:retained-browser-parity',tuple:structuredClone(nativeTuple),operation:'migrate_public_source',
    source_expected_A:expectedA,timeout_ms:60000,signature_policy:{requireSignature:false,expectedPublicKeyHex:null}});
  assert.equal(migReq.status,'admitted_request');
  const migrated=await migration.migratePublicSourceNode(bytes,migReq.request,migration.createNativeSourceMigrationAuthority(()=>true));
  assert.equal(migrated.status,'migrated');
  const bytes06=new Uint8Array(migrated.bytes);
  const wholeCandidate={request_id:'admit:06',tuple:nativeTuple,budget_bytes:8000000,mode:'whole_asset',selection:null,handle:null};
  const nodeAdmitted=await bn.admitSectionBytesNode(bytes06,req('@aikdna/kdna-core/sections-node').admitSectionRequest(wholeCandidate),bn.createNativeSectionByteReadAuthority(()=>true));
  const browserAdmitted=await bb.admitSectionBytesBrowser(bytes06,bb.admitBrowserSectionRequestJson(JSON.stringify(wholeCandidate)),bb.createNativeBrowserSectionReadAuthority(()=>true));
  assert.equal(nodeAdmitted.status,'accepted');
  assert.equal(browserAdmitted.status,'accepted');
  const makeObs=({request,preparation})=>{
    const scope=[...new Set([...preparation.intent.projection_node_ids,...preparation.intent.descriptor_node_ids,...preparation.intent.issuable_handle_scopes.flatMap(t=>t.scope)])]
      .sort((a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b)));
    return {host_id:'host:retained',host_epoch:'epoch:1',decision_id:'dec:1',operation_id:preparation.intent.operation_id,
      request_id:request.request_id,request_digest:preparation.request_digest,origin:preparation.origin,
      intent_digest:preparation.intent_digest,asset:preparation.asset,tuple:preparation.tuple,scope,
      issued_at:900,expires_at:2000,current_ms:1000,decision:'allow',policy_id:'policy:retained'};
  };
  const nodeHost=rnRead.createTrustedHostReadProvider({observe:makeObs,deliver:()=>true});
  const browserHost=rbRead.createTrustedHostReadProviderJson(ctx=>JSON.stringify(makeObs(ctx)),()=>true);
  const selCandidate={request_id:'sel:qA',tuple:nativeTuple,budget_bytes:8000000,mode:'exact_selection',
    selection:{asset_id:asset.manifest.asset_id,asset_version:asset.manifest.version,judgment_ids:['qA']},handle:null};
  const nodeSelReq=rnCore.admitRetainedSectionRequest(selCandidate);
  const browserSelReq=rbCore.admitRetainedSectionRequestJson(JSON.stringify(selCandidate));
  assert.equal(nodeSelReq.status,'admitted_request');
  assert.equal(browserSelReq.status,'admitted_request');
  const nodePrep=await rnCore.prepareRetainedSectionRead(nodeAdmitted.snapshot,nodeSelReq.request,rnCore.createRetainedSectionReadAuthority(()=>true));
  const browserPrep=await rbCore.prepareRetainedSectionRead(browserAdmitted.snapshot,browserSelReq.request,rbCore.createRetainedSectionReadAuthorityJson(()=>true));
  assert.equal(nodePrep.status,'prepared');
  assert.equal(browserPrep.status,'prepared');
  const nodeRes=await rnRead.readRetainedSection(nodePrep.prepared,nodeHost);
  const browserRes=await rbRead.readRetainedSection(browserPrep.prepared,browserHost);
  assert.equal(nodeRes.envelope?.status,'ready',JSON.stringify(nodeRes));
  assert.equal(browserRes.envelope?.status,'ready',JSON.stringify(browserRes));
  const nodeBody=projectModelView(nodeRes,{mode:'exact_selection'});
  const browserBody=projectModelView(browserRes,{mode:'exact_selection'});
  const scrubHandles=content=>({...content,closure:content.closure.map(e=>e.state==='reduced'?{...e,handle_id:'<minted>'}:e)});
  assert.deepEqual(scrubHandles(browserBody.content),scrubHandles(nodeBody.content));
  const reduced=browserBody.content.closure.filter(e=>e.state==='reduced');
  assert.deepEqual(reduced.map(e=>e.target.id),['qB','qC']);
  for(const entry of reduced){
    const browserHandle=browserRes.envelope.content.expansion_handles.find(h=>h.handle_id===entry.handle_id);
    const nodeEntry=nodeBody.content.closure.find(e=>e.id===entry.id);
    const nodeHandle=nodeRes.envelope.content.expansion_handles.find(h=>h.handle_id===nodeEntry.handle_id);
    assert.ok(browserHandle&&nodeHandle);
    const bExpReq=rbCore.admitRetainedSectionRequestJson(JSON.stringify({request_id:'exp:'+entry.target.id,tuple:nativeTuple,budget_bytes:8000000,mode:'expand',selection:browserRes.envelope.content.selected,handle:browserHandle}));
    const nExpReq=rnCore.admitRetainedSectionRequest({request_id:'exp:'+entry.target.id,tuple:nativeTuple,budget_bytes:8000000,mode:'expand',selection:nodeRes.envelope.content.selected,handle:nodeHandle});
    const bExpPrep=await rbCore.prepareRetainedSectionRead(browserAdmitted.snapshot,bExpReq.request,rbCore.createRetainedSectionReadAuthorityJson(()=>true));
    const nExpPrep=await rnCore.prepareRetainedSectionRead(nodeAdmitted.snapshot,nExpReq.request,rnCore.createRetainedSectionReadAuthority(()=>true));
    const bExpRes=await rbRead.readRetainedSection(bExpPrep.prepared,browserHost);
    const nExpRes=await rnRead.readRetainedSection(nExpPrep.prepared,nodeHost);
    assert.equal(bExpRes.envelope?.status,'ready',JSON.stringify(bExpRes));
    assert.equal(nExpRes.envelope?.status,'ready',JSON.stringify(nExpRes));
    assert.deepEqual(bExpRes.envelope.content.closure,nExpRes.envelope.content.closure);
    assert.deepEqual(bExpRes.envelope.content.references,nExpRes.envelope.content.references);
  }
});
test('reduced closure peers (qualify, conflict, support) preserve scope, boundaries, exceptions, and misuse in --view body',async()=>{
  const {result}=await readMembers({edit:asset=>{
    asset.payload.relationships.push(
      {id:'rel-qualify-qb',kind:{term:'qualify'},direction:'directed',
       participants:[{judgment_ref:'qB',role:{term:'qualifier'}},{judgment_ref:'qA',role:{term:'qualified'}}],
       operator:{term:'qualifies'},effect:{term:'limits_interpretation'},
       statement:'Synthetic qualify relation: qB constrains qA.'},
      {id:'rel-conflict-qc',kind:{term:'conflict'},direction:'undirected',
       participants:[{judgment_ref:'qA',role:{term:'side_a'}},{judgment_ref:'qC',role:{term:'side_b'}}],
       operator:{term:'conflicts_with'},effect:{term:'preserves_disagreement'},
       statement:'Synthetic conflict relation: qA conflicts with qC.'});
    asset.payload.conditions.push(
      {id:'cond-emergency',owner_ref:{kind:'judgment',id:'qB'},expression:{kind:'interpreted',statement:'Only when a documented safety threshold is breached.'}},
      {id:'cond-audit',owner_ref:{kind:'judgment',id:'qC'},expression:{kind:'interpreted',statement:'Only after independent sign-off is logged.'}});
    const qb=asset.payload.judgments.find(j=>j.id==='qB');
    qb.scope={statement:'Applies during live operational changes with stakeholder commitments.'};
    qb.boundaries={state:'provided',value:[{id:'b-qb-safety',effect:'limit',statement:'Must obtain stakeholder consent before altering committed safety outcomes.',declared_by:qb.subject.actor_ids[0],applies_to:{kind:'judgments',judgment_refs:['qB']},exception_refs:['ex-qb-emergency']}]};
    qb.exceptions={state:'provided',value:[{id:'ex-qb-emergency',statement:'May execute emergency stop-loss override with rollback log.',boundary_ref:'b-qb-safety',applies_to:{kind:'judgments',judgment_refs:['qB']},when:{kind:'condition',id:'cond-emergency'},effect:{kind:'waive'}}]};
    qb.misuse={state:'provided',value:[{id:'m-qb-silent',statement:'Do not apply silently to bypass accountability sign-off.'}]};
    const qc=asset.payload.judgments.find(j=>j.id==='qC');
    qc.scope={statement:'Applies to irreversible deployment rollouts.'};
    qc.boundaries={state:'provided',value:[{id:'b-qc-freeze',effect:'exclude',statement:'Out of scope when rollback telemetry is missing.',declared_by:qc.subject.actor_ids[0],applies_to:{kind:'judgments',judgment_refs:['qC']},exception_refs:['ex-qc-audit']}]};
    qc.exceptions={state:'provided',value:[{id:'ex-qc-audit',statement:'Permitted with logged sign-off.',boundary_ref:'b-qc-freeze',applies_to:{kind:'judgments',judgment_refs:['qC']},when:{kind:'condition',id:'cond-audit'},effect:{kind:'waive'}}]};
    qc.misuse={state:'provided',value:[{id:'m-qc-rush',statement:'Never treat speed as permission to skip telemetry checks.'}]};
  }});
  for(const input of [result,asRetained(result,{mode:'exact_selection'})]){
    const body=projectModelView(input,{mode:'exact_selection'});
    for(const peerId of ['qB','qC']){
      const rawEntry=input.envelope.content.closure.find(e=>e.role==='judgment'&&e.target.id===peerId);
      const reducedEntry=body.content.closure.find(e=>e.role==='judgment'&&e.target.id===peerId);
      assert.equal(reducedEntry.state,'reduced');
      assert.equal(reducedEntry.body_delivery,'deferred');
      assert.equal(typeof reducedEntry.handle_id,'string');
      assert.deepEqual(reducedEntry.value.scope,rawEntry.value.scope,`${peerId} preserves scope`);
      assert.deepEqual(reducedEntry.value.boundaries,rawEntry.value.boundaries,`${peerId} preserves boundaries`);
      assert.deepEqual(reducedEntry.value.exceptions,rawEntry.value.exceptions,`${peerId} preserves exceptions`);
      assert.deepEqual(reducedEntry.value.misuse,rawEntry.value.misuse,`${peerId} preserves misuse`);
      assert.equal(reducedEntry.value.markers.boundaries,'provided');
      assert.equal(reducedEntry.value.markers.exceptions,'provided');
      for(const foldedField of ['method','result_contract','result','reason_refs','material_refs','ports','inputs','content_uses'])
        assert.equal(Object.hasOwn(reducedEntry.value,foldedField),false,`${peerId} still folds ${foldedField}`);
    }
  }
});
test('exact_selection --view body surfaces lean deferred_summary for expandable examples without inflating to full view',async()=>{
  const {asset,admitted,host,result}=await readMembers({edit:asset=>{
    addMemberGraph(asset);
    asset.payload.examples[0].adopted_judgments=[{kind:'local',judgment_id:'qA'}];
    asset.payload.examples.push({
      ...structuredClone(asset.payload.examples[0]),
      id:'e1',
      title:'Second deferred example for qA',
      results:[{...structuredClone(asset.payload.examples[0].results[0]),id:'er1'}],
    });
  }});
  const body=projectModelView(result,{mode:'exact_selection'});
  const full=projectModelView(result,{view:'full',mode:'exact_selection'});
  assert.ok(body.content.deferred_summary,'deferred_summary is emitted when deferred examples exist');
  assert.equal(body.content.deferred_summary.counts_by_kind.example,2);
  assert.ok(body.content.deferred_summary.total>=2);
  // Reduced closure members (qB, qC) are already surfaced in content.closure with their own handles.
  assert.equal(body.content.deferred_summary.counts_by_kind.judgment,undefined);
  const exampleItems=body.content.deferred_summary.items.filter(item=>item.kind==='example');
  assert.equal(exampleItems.length,2);
  for(const item of exampleItems){
    assert.equal(typeof item.id,'string');
    assert.equal(typeof item.display_name,'string');
    assert.equal(typeof item.handle_id,'string');
    const handle=result.envelope.content.expansion_handles.find(h=>h.handle_id===item.handle_id);
    assert.ok(handle,'deferred_summary item handle_id matches issued expansion handle');
    const expandReq={...F.candidate(tuple,asset,'whole_asset','x',8000000),mode:'expand',selection:result.envelope.content.selected,handle};
    const expanded=await readBrowser(admitted.snapshot,expandReq,control,host.provider);
    assert.equal(expanded.envelope.status,'ready');
    assert.ok(expanded.envelope.content.closure.some(n=>n.target.kind==='example'&&n.target.id===item.id));
  }
  assert.ok(JSON.stringify(body).length<JSON.stringify(full).length,'body with deferred_summary stays smaller than full view');
  // Cap check: >64 deferred items caps items list at 64, prioritizes examples, and marks truncated.
  const synthetic=thaw(result);
  for(let i=0;i<70;i++){
    synthetic.envelope.content.asset_index.push({
      target:{kind:'revision',id:'rev:'+i},
      owner:{kind:'asset',id:asset.manifest.asset_uid},
      display_name:'Revision '+i,
      body_delivery:'deferred',
      handle_id:'handle:rev:'+i,
    });
  }
  const capped=projectModelView(synthetic,{mode:'exact_selection'});
  assert.equal(capped.content.deferred_summary.total,70+body.content.deferred_summary.total);
  assert.equal(capped.content.deferred_summary.truncated,true);
  assert.equal(capped.content.deferred_summary.items.length,64);
  assert.equal(capped.content.deferred_summary.items[0].kind,'example','examples are prioritized ahead of capped kinds');
});
test('L0 catalog enriches raw and body with display_name, title, version, highest_question, reading-sections, and deferred_counts (<10KB on 30-judgment asset)',async()=>{
  const crypto=require('node:crypto');
  const migration=req('@aikdna/kdna-core/source-migration-node');
  const bn=req('@aikdna/kdna-core/sections-bytes-node');
  const bb=req('@aikdna/kdna-core/sections-bytes-browser');
  const rnCore=req('@aikdna/kdna-core/retained-sections-node');
  const rbCore=req('@aikdna/kdna-core/retained-sections-browser');
  const rnRead=req('@aikdna/kdna-read/retained-sections-node');
  const rbRead=req('@aikdna/kdna-read/retained-sections-browser');
  const nativeTuple=require(path.join(coreDir,'src/public-contract/sections/contract.json')).module.versionTuple;
  const {asset,bytes}=prepared('complex',a=>{
    a.manifest.title='Decision Principles (30 Judgments)';
    a.manifest.version='1.2.0';
    a.payload.asset.asset_version='1.2.0';
    a.payload.declarations.highest_question={state:'provided',value:'How should an operator balance speed, quality, and explicit risk boundaries?'};
    const template=structuredClone(a.payload.judgments[0]);
    template.parent_ref=null;
    const baseIds=a.payload.judgments.map(j=>j.id);
    for(let i=baseIds.length;i<30;i++){
      const id='q'+String(i+1).padStart(2,'0');
      const j=structuredClone(template);
      j.id=id;
      j.focus=`Principle ${i+1}: when should an operator pause before committing?`;
      j.result_contract={...structuredClone(j.result_contract),id:`out-${id}`};
      j.result={...structuredClone(j.result),contract_ref:`out-${id}`};
      j.method={
        ...structuredClone(j.method),
        components:j.method.components.map((c,idx)=>({...c,id:`${id}-c${idx}`})),
      };
      j.method.units=undefined;
      j.method.plan=undefined;
      delete j.method.units;
      delete j.method.plan;
      j.method.components=j.method.components.slice(0,3);
      j.method.method={term:'criteria_comparison',vocabulary:'core'};
      j.method.components[0].role='criterion';
      j.method.components[1].role='comparison_method';
      j.method.components[2].role='decision_rule';
      j.ports=[];
      j.inputs=[];
      j.content_uses=[];
      a.payload.judgments.push(j);
      a.payload.reading_order.push(id);
    }
    const allIds=a.payload.judgments.map(j=>j.id);
    const sections=[
      {id:'section:1',number:'1',title:'Read the Situation',range:'#01-#06',judgment_ids:allIds.slice(0,6)},
      {id:'section:2',number:'2',title:'Weigh Trade-offs',range:'#07-#12',judgment_ids:allIds.slice(6,12)},
      {id:'section:3',number:'3',title:'Execute and Close',range:'#13-#18',judgment_ids:allIds.slice(12,18)},
      {id:'section:4',number:'4',title:'Coordinate Teams',range:'#19-#24',judgment_ids:allIds.slice(18,24)},
      {id:'section:5',number:'5',title:'Resolve Disputes',range:'#25-#30',judgment_ids:allIds.slice(24,30)},
    ];
    a.payload.extensions=[{
      id:'extension:reading-sections',
      critical:false,
      definition:'kdna.reading-sections/1',
      value:{
        kind:'record',
        fields:[
          {name:'semantic_inheritance',value:{kind:'text',value:'none'}},
          {name:'sections',value:{kind:'list',items:sections.map(s=>({
            kind:'record',
            fields:[
              {name:'id',value:{kind:'text',value:s.id}},
              {name:'number',value:{kind:'text',value:s.number}},
              {name:'title',value:{kind:'text',value:s.title}},
              {name:'range',value:{kind:'text',value:s.range}},
              {name:'judgment_ids',value:{kind:'list',items:s.judgment_ids.map(id=>({kind:'text',value:id}))}},
            ],
          }))}},
        ],
      },
    }];
    const baseEx=structuredClone(a.payload.examples[0]);
    for(let i=1;i<12;i++){
      a.payload.examples.push({
        ...structuredClone(baseEx),
        id:`e${i}`,
        title:`Illustrative Case ${i}`,
        results:[{...structuredClone(baseEx.results[0]),id:`er${i}`}],
      });
    }
  });
  const expectedA='sha256:'+crypto.createHash('sha256').update(bytes).digest('hex');
  const migReq=migration.admitSourceMigrationRequest({
    request_id:'mig:catalog-overview-30',tuple:structuredClone(nativeTuple),operation:'migrate_public_source',
    source_expected_A:expectedA,timeout_ms:60000,signature_policy:{requireSignature:false,expectedPublicKeyHex:null}});
  assert.equal(migReq.status,'admitted_request');
  const migrated=await migration.migratePublicSourceNode(bytes,migReq.request,migration.createNativeSourceMigrationAuthority(()=>true));
  assert.equal(migrated.status,'migrated',JSON.stringify(migrated));
  const bytes06=new Uint8Array(migrated.bytes);
  const wholeCandidate={request_id:'admit:cat30',tuple:nativeTuple,budget_bytes:8000000,mode:'whole_asset',selection:null,handle:null};
  const nodeAdmitted=await bn.admitSectionBytesNode(bytes06,req('@aikdna/kdna-core/sections-node').admitSectionRequest(wholeCandidate),bn.createNativeSectionByteReadAuthority(()=>true));
  const browserAdmitted=await bb.admitSectionBytesBrowser(bytes06,bb.admitBrowserSectionRequestJson(JSON.stringify(wholeCandidate)),bb.createNativeBrowserSectionReadAuthority(()=>true));
  assert.equal(nodeAdmitted.status,'accepted');
  assert.equal(browserAdmitted.status,'accepted');
  const makeObs=({request,preparation})=>{
    const scope=[...new Set([...preparation.intent.projection_node_ids,...preparation.intent.descriptor_node_ids,...preparation.intent.issuable_handle_scopes.flatMap(t=>t.scope)])]
      .sort((a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b)));
    return {host_id:'host:cat30',host_epoch:'epoch:1',decision_id:'dec:cat30',operation_id:preparation.intent.operation_id,
      request_id:request.request_id,request_digest:preparation.request_digest,origin:preparation.origin,
      intent_digest:preparation.intent_digest,asset:preparation.asset,tuple:preparation.tuple,scope,
      issued_at:900,expires_at:2000,current_ms:1000,decision:'allow',policy_id:'policy:cat30'};
  };
  const nodeHost=rnRead.createTrustedHostReadProvider({observe:makeObs,deliver:()=>true});
  const browserHost=rbRead.createTrustedHostReadProviderJson(ctx=>JSON.stringify(makeObs(ctx)),()=>true);
  const catCandidate={request_id:'cat:30',tuple:nativeTuple,budget_bytes:8000000,mode:'catalog',selection:null,handle:null};
  const nodePrep=await rnCore.prepareRetainedSectionRead(nodeAdmitted.snapshot,rnCore.admitRetainedSectionRequest(catCandidate).request,rnCore.createRetainedSectionReadAuthority(()=>true));
  const browserPrep=await rbCore.prepareRetainedSectionRead(browserAdmitted.snapshot,rbCore.admitRetainedSectionRequestJson(JSON.stringify(catCandidate)).request,rbCore.createRetainedSectionReadAuthorityJson(()=>true));
  assert.equal(nodePrep.status,'prepared');
  assert.equal(browserPrep.status,'prepared');
  const nodeRaw=await rnRead.readRetainedSection(nodePrep.prepared,nodeHost);
  const browserRaw=await rbRead.readRetainedSection(browserPrep.prepared,browserHost);
  assert.equal(nodeRaw.envelope?.status,'catalog_only',JSON.stringify(nodeRaw));
  assert.equal(browserRaw.envelope?.status,'catalog_only',JSON.stringify(browserRaw));
  assert.deepEqual(browserRaw.envelope.content.catalog_overview,nodeRaw.envelope.content.catalog_overview);
  const rawOverview=nodeRaw.envelope.content.catalog_overview;
  assert.equal(rawOverview.title,'Decision Principles (30 Judgments)');
  assert.equal(rawOverview.display_name,'Decision Principles (30 Judgments)');
  assert.equal(rawOverview.version,'1.2.0');
  assert.equal(rawOverview.highest_question,'How should an operator balance speed, quality, and explicit risk boundaries?');
  assert.equal(rawOverview.sections.length,5);
  assert.equal(rawOverview.sections[0].title,'Read the Situation');
  assert.equal(rawOverview.sections[0].judgment_ids.length,6);
  assert.equal(rawOverview.sections[4].title,'Resolve Disputes');
  assert.deepEqual(rawOverview.deferred_counts,{total:13,examples:12,revisions:1});
  const body=projectModelView(nodeRaw,{mode:'catalog'});
  assert.equal(body.status,'catalog_only');
  assert.equal(body.content.catalog.length,30);
  assert.deepEqual(body.content.catalog_overview,rawOverview);
  const bodyBytes=Buffer.byteLength(JSON.stringify(body),'utf8');
  assert.ok(bodyBytes<10240,`30-judgment catalog body must stay < 10 KB (observed ${bodyBytes} bytes)`);
});
test('compact 1.2.0 retains standalone unembedded restrictions, omits verbatim result copy, and scopes peer attachments', async () => {
  const { result: simpleRes } = await readFull('simple', 'exact_selection', ({ payload }) => {
    const j0 = payload.judgments[0];
    j0.core_expression = { kind: 'authored', statement: j0.result.value.value, qualification_refs: [] };
  });
  const simpleCompact = compactReadResult(projectModelView(simpleRes, { mode: 'exact_selection' }));
  assert.equal(simpleCompact.judgments[0].body.result, undefined, 'verbatim result copy of core_expression.statement is omitted');
  const { result } = await readMembers({ edit: asset => {
    addMemberGraph(asset);
    const qa = asset.payload.judgments.find(j => j.id === 'qA');
    const qb = asset.payload.judgments.find(j => j.id === 'qB');
    asset.payload.reasons.push(
      { id: 'r-qa', role: 'support', judgment_ref: 'qA', statement: 'Selected judgment reason.', component_refs: [] },
      { id: 'r-qb', role: 'support', judgment_ref: 'qB', statement: 'Peer judgment reason that belongs behind qB handle.', component_refs: [] },
    );
    qa.reason_refs.push('r-qa');
    qb.reason_refs.push('r-qb');
  }});
  const view = projectModelView(result, { mode: 'exact_selection' });
  const compact = compactReadResult(view);
  assert.ok(compact.reasons.some(r => r.id === 'r-qa'), 'selected judgment reason is kept');
  assert.ok(!compact.reasons.some(r => r.id === 'r-qb'), 'reduced peer reason is scoped out of compact exact_selection');
  // Standalone non-asset restriction whose owner is not embedded stays in local_restrictions.
  const synthetic = thaw(view);
  synthetic.content.closure.push({
    id: 'boundary:standalone-replacement',
    role: 'boundary',
    target: { kind: 'boundary', id: 'standalone-replacement' },
    owner: { kind: 'exception', id: 'unembedded-exc' },
    owner_judgment_id: 'qA',
    activation: { kind: 'exception', exception_ref: { kind: 'exception', id: 'unembedded-exc' } },
    value: { id: 'standalone-replacement', effect: 'limit', statement: 'Standalone conditional limit.' },
  });
  const withStandalone = compactReadResult(synthetic);
  assert.equal(withStandalone.local_restrictions?.length, 1);
  assert.equal(withStandalone.local_restrictions[0].value.id, 'standalone-replacement');
  assert.equal(withStandalone.local_restrictions[0].activation.kind, 'exception');
  // includeHandles: false strips handle_id strings from related_judgments and deferred_summary.
  const modelOnly = compactReadResult(view, { includeHandles: false });
  assert.ok(modelOnly.related_judgments.every(r => r.handle_id === undefined));
  if (modelOnly.deferred_summary) {
    assert.ok(modelOnly.deferred_summary.items.every(i => i.handle_id === undefined));
  }
});
test('compact 1.2.0 RFC-0005 budgetStrategy degrade preserves Tier-0 safety floor and emits truncation_diagnostic', async () => {
  const { result } = await readMembers({ edit: asset => {
    asset.manifest.summary = 'Detailed asset summary for degradation tier testing. '.repeat(8).trim();
    asset.payload.kernel.purpose = { kind: 'authored', statement: 'Authored purpose statement for degradation testing. '.repeat(6).trim() };
    asset.payload.relationships.push(
      { id: 'rel-support-qb', kind: { term: 'support' }, direction: 'directed',
        participants: [{ judgment_ref: 'qB', role: { term: 'supporter' } }, { judgment_ref: 'qA', role: { term: 'claim' } }],
        operator: { term: 'supports' }, effect: { term: 'offers_support' }, statement: 'qB supports qA with background reasoning.' },
      { id: 'rel-conflict-qc', kind: { term: 'conflict' }, direction: 'undirected',
        participants: [{ judgment_ref: 'qA', role: { term: 'side_a' } }, { judgment_ref: 'qC', role: { term: 'side_b' } }],
        operator: { term: 'conflicts_with' }, effect: { term: 'preserves_disagreement' }, statement: 'qA conflicts with qC; must surface counterweight.' });
    asset.payload.shared_declarations.push(
      { id: 'sd-wv', kind: 'worldview', subject: { actor_ids: [asset.payload.actors[0].id], statement: 'Test author worldview.' }, applies_to: { kind: 'asset' }, value: ['Worldview prose '.repeat(30).trim()] },
      { id: 'sd-vo', kind: 'value_order', subject: { actor_ids: [asset.payload.actors[0].id], statement: 'Test author values.' }, applies_to: { kind: 'asset' }, value: ['Safety before speed', 'Explicit consent before automation'] });
    const qa = asset.payload.judgments.find(j => j.id === 'qA');
    const applies_to = { kind: 'judgments', judgment_refs: ['qA'] };
    asset.payload.conditions.push({ id: 'cond-stop', owner_ref: { kind: 'judgment', id: 'qA' }, expression: { kind: 'interpreted', statement: 'When harm exceeds stop-loss threshold.' } });
    qa.boundaries = { state: 'provided', value: [{ id: 'b-qa', effect: 'limit', statement: 'Never bypass safety gate.', declared_by: qa.subject.actor_ids[0], applies_to, exception_refs: ['ex-qa'] }] };
    qa.exceptions = { state: 'provided', value: [{ id: 'ex-qa', statement: 'Emergency stop-loss override.', boundary_ref: 'b-qa', applies_to, when: { kind: 'condition', id: 'cond-stop' }, effect: { kind: 'replace_limit', replacement: { id: 'b-qa-rep', effect: 'limit', statement: 'Only reversible containment actions.', declared_by: qa.subject.actor_ids[0], applies_to, exception_refs: [] } } }] };
    qa.misuse = { state: 'provided', value: [{ id: 'm-qa', statement: 'Do not invoke without audit log.' }] };
    asset.payload.reasons.push({ id: 'r-qa-long', role: 'support', judgment_ref: 'qA', statement: 'Long supporting rationale prose. '.repeat(25).trim(), component_refs: [] });
    qa.reason_refs.push('r-qa-long');
  }});
  const view = projectModelView(result, { mode: 'exact_selection' });
  const fullCompact = compactReadResult(view);
  const fullBytes = Buffer.byteLength(JSON.stringify(fullCompact), 'utf8');
  // Budget forcing degradation past Tier 5..2 into Tier 1 while still fitting Tier-0 safety floor.
  let floorBytes;
  assert.throws(
    () => compactReadResult(view, { maxBytes: 100, budgetStrategy: 'degrade' }),
    err => {
      assert.equal(err.code, 'READ_BUDGET_INSUFFICIENT');
      assert.equal(err.requiredBytes, fullBytes);
      assert.ok(Number.isSafeInteger(err.floorBytes) && err.floorBytes > 100 && err.floorBytes < fullBytes);
      assert.equal(err.truncation_diagnostic?.code, 'READ_COMPACT_DEGRADED');
      assert.equal(err.truncation_diagnostic?.safety_floor_preserved, true);
      floorBytes = err.floorBytes;
      return true;
    },
  );
  // Exact floor budget succeeds and preserves every Tier-0 safety constraint!
  const degraded = compactReadResult(view, { maxBytes: floorBytes, budgetStrategy: 'degrade' });
  const actualBytes = Buffer.byteLength(JSON.stringify(degraded), 'utf8');
  assert.ok(actualBytes <= floorBytes, `degraded bytes ${actualBytes} must fit ${floorBytes}`);
  assert.equal(degraded.truncation_diagnostic.code, 'READ_COMPACT_DEGRADED');
  assert.equal(degraded.truncation_diagnostic.policy, 'rfc-0005-safety-first');
  assert.equal(degraded.truncation_diagnostic.actual_bytes, actualBytes);
  assert.equal(degraded.truncation_diagnostic.untruncated_bytes, fullBytes);
  assert.equal(degraded.truncation_diagnostic.safety_floor_preserved, true);
  assert.ok(degraded.truncation_diagnostic.tiers_applied.includes('tier2_support_and_complement_peers'));
  // Tier-0 invariants preserved verbatim:
  assert.equal(degraded.judgments[0].body.boundaries.value[0].id, 'b-qa');
  assert.equal(degraded.judgments[0].body.exceptions.value[0].effect.replacement.id, 'b-qa-rep');
  assert.equal(degraded.judgments[0].body.misuse.value[0].id, 'm-qa');
  assert.ok(degraded.declarations.conditions.some(c => c.id === 'cond-stop'));
  assert.ok(degraded.declarations.shared_declarations.some(sd => sd.kind === 'value_order'));
  assert.ok(!degraded.declarations.shared_declarations.some(sd => sd.kind === 'worldview'), 'worldview dropped in Tier 1 while value_order preserved');
  assert.ok(degraded.related_judgments.some(r => r.id === 'qC'), 'conflict brake peer qC preserved');
  assert.ok(!degraded.related_judgments.some(r => r.id === 'qB'), 'support-only peer qB degraded in Tier 2');
  assert.ok(degraded.relationships.some(r => r.kind?.term === 'conflict'));
  assert.ok(!degraded.relationships.some(r => r.kind === 'support'));
  // C2: support-only peer qB starts degraded as a deferred stub so loaded_judgment_ids stays honest before & after Tier-2 degradation
  const qbBefore = fullCompact.related_judgments.find(r => r.id === 'qB');
  assert.equal(qbBefore?.relation, 'support');
  assert.equal(qbBefore?.deferred, true);
  assert.equal(qbBefore?.body, undefined);
  assert.deepEqual(fullCompact.loaded_judgment_ids, ['qA', 'qC']);
  assert.deepEqual(degraded.loaded_judgment_ids, ['qA', 'qC']);
  // C1 + C3: precedence_notice emitted directly before budget metering and degraded fields recorded in omitted_fields
  assert.equal(Object.keys(fullCompact)[0], 'precedence_notice');
  assert.equal(degraded.precedence_notice, REALITY_FIRST_PREAMBLE);
  assert.equal(degraded.truncated, true);
  assert.ok(Array.isArray(degraded.omitted_fields) && degraded.omitted_fields.includes('reasons'));
  assert.equal(typeof degraded.full_read_hint, 'string');
});
test('compact 1.2.0 preserves expanded revisions and supports focused target-only expand projection', async () => {
  const { asset, admitted, host, result } = await readMembers({ edit: a => {
    addMemberGraph(a);
    a.payload.examples[0].adopted_judgments = [{ kind: 'local', judgment_id: 'qA' }];
  }});
  const exHandle = result.envelope.content.expansion_handles.find(h => h.target.kind === 'example');
  assert.ok(exHandle);
  const expEx = await readBrowser(admitted.snapshot, { ...F.candidate(tuple, asset, 'whole_asset', 'x', 8000000), mode: 'expand', selection: result.envelope.content.selected, handle: exHandle }, control, host.provider);
  assert.equal(expEx.envelope.status, 'ready');
  const expExView = projectModelView(expEx, { mode: 'expand' });
  const fullExpCompact = compactReadResult(expExView);
  const targetOnly = compactReadResult(expExView, { target: exHandle.target });
  assert.deepEqual(targetOnly.expanded_target, exHandle.target);
  assert.equal(targetOnly.examples.length, 1);
  assert.equal(targetOnly.examples[0].id, exHandle.target.id);
  assert.equal(targetOnly.judgments, undefined);
  assert.equal(targetOnly.related_judgments, undefined);
  assert.ok(Buffer.byteLength(JSON.stringify(targetOnly), 'utf8') < Buffer.byteLength(JSON.stringify(fullExpCompact), 'utf8'));
  // Revision expansion via whole_asset handle preserves compact.revisions (previously dropped)
  const whole = await readBrowser(admitted.snapshot, request(asset, 'whole_asset'), control, host.provider);
  const revHandle = whole.envelope.content.expansion_handles.find(h => h.target.kind === 'revision');
  assert.ok(revHandle);
  const expRev = await readBrowser(admitted.snapshot, { ...F.candidate(tuple, asset, 'whole_asset', 'x', 8000000), mode: 'expand', selection: null, handle: revHandle }, control, host.provider);
  assert.equal(expRev.envelope.status, 'ready');
  const expRevView = projectModelView(expRev, { mode: 'expand' });
  const revCompact = compactReadResult(expRevView);
  assert.equal(revCompact.revisions?.length, 1);
  assert.equal(revCompact.revisions[0].id, revHandle.target.id);
  const revFocused = compactReadResult(expRevView, { target: revHandle.target });
  assert.equal(revFocused.revisions?.length, 1);
  assert.equal(revFocused.judgments, undefined);
  // Display name normalization strips double revision:revision: prefix in deferred_summary
  const wholeView = projectModelView(whole, { mode: 'whole_asset' });
  for (const item of wholeView.content.deferred_summary?.items ?? []) {
    assert.ok(!item.display_name.startsWith(`${item.kind}:${item.kind}:`), `no double prefix: ${item.display_name}`);
  }
});
test('fingerprint.trust, enriched catalog orientation, and retained-plan equivalence/speed across 40-judgment graph', async () => {
  const crypto = require('node:crypto');
  const migration = req('@aikdna/kdna-core/source-migration-node');
  const bn = req('@aikdna/kdna-core/sections-bytes-node');
  const bb = req('@aikdna/kdna-core/sections-bytes-browser');
  const rnCore = req('@aikdna/kdna-core/retained-sections-node');
  const rbCore = req('@aikdna/kdna-core/retained-sections-browser');
  const { buildCatalogOverview } = require('../src/util.js');
  const nativeTuple = require(path.join(coreDir, 'src/public-contract/sections/contract.json')).module.versionTuple;
  const { asset, bytes } = prepared('complex', a => {
    a.manifest.creator = { id: a.payload.actors[0].id, name: 'Test Author', kind: 'person' };
    a.manifest.license = { identifier: 'CC-BY-4.0', uri: 'https://creativecommons.org/licenses/by/4.0/' };
    a.payload.shared_declarations.push({ id: 'sd-order', kind: 'value_order', subject: { actor_ids: [a.payload.actors[0].id], statement: 'Test author value order.' }, applies_to: { kind: 'asset' }, value: ['Integrity first', 'Clarity second'] });
    const template = structuredClone(a.payload.judgments.find(j => j.id === 'qC'));
    template.parent_ref = null;
    for (let i = a.payload.judgments.length; i < 40; i++) {
      const id = 'q' + String(i + 1).padStart(2, '0');
      const j = structuredClone(template);
      j.id = id;
      j.focus = `Question ${i + 1}`;
      j.result_contract = { ...structuredClone(j.result_contract), id: `out-${id}` };
      j.result = { ...structuredClone(j.result), contract_ref: `out-${id}` };
      j.method = { ...structuredClone(j.method), components: j.method.components.map((c, idx) => ({ ...c, id: `${id}-c${idx}` })) };
      j.ports = []; j.inputs = []; j.content_uses = []; j.reason_refs = [];
      a.payload.judgments.push(j);
      a.payload.reading_order.push(id);
    }
    for (let i = 5; i < 35; i++) {
      a.payload.relationships.push({
        id: `rel-chain-${i}`, kind: { term: 'support' }, direction: 'directed',
        participants: [{ judgment_ref: a.payload.judgments[i - 1].id, role: { term: 'supporter' } }, { judgment_ref: a.payload.judgments[i].id, role: { term: 'claim' } }],
        operator: { term: 'supports' }, effect: { term: 'offers_support' }, statement: `Chain link ${i}`,
      });
    }
  });
  const expectedA = 'sha256:' + crypto.createHash('sha256').update(bytes).digest('hex');
  const migReq = migration.admitSourceMigrationRequest({
    request_id: 'mig:perf40', tuple: structuredClone(nativeTuple), operation: 'migrate_public_source',
    source_expected_A: expectedA, timeout_ms: 60000, signature_policy: { requireSignature: false, expectedPublicKeyHex: null },
  });
  const migrated = await migration.migratePublicSourceNode(bytes, migReq.request, migration.createNativeSourceMigrationAuthority(() => true));
  const bytes06 = new Uint8Array(migrated.bytes);
  const wholeCand = { request_id: 'admit:perf40', tuple: nativeTuple, budget_bytes: 8000000, mode: 'whole_asset', selection: null, handle: null };
  const nodeAdmitted = await bn.admitSectionBytesNode(bytes06, req('@aikdna/kdna-core/sections-node').admitSectionRequest(wholeCand), bn.createNativeSectionByteReadAuthority(() => true));
  const browserAdmitted = await bb.admitSectionBytesBrowser(bytes06, bb.admitBrowserSectionRequestJson(JSON.stringify(wholeCand)), bb.createNativeBrowserSectionReadAuthority(() => true));
  const selCand = { request_id: 'sel:perf40', tuple: nativeTuple, budget_bytes: 8000000, mode: 'exact_selection', selection: { asset_id: asset.manifest.asset_id, asset_version: asset.manifest.version, judgment_ids: ['q10', 'q20', 'q30', 'q35', 'q39'] }, handle: null };
  const t0 = Date.now();
  const nodePrep = await rnCore.prepareRetainedSectionRead(nodeAdmitted.snapshot, rnCore.admitRetainedSectionRequest(selCand).request, rnCore.createRetainedSectionReadAuthority(() => true));
  const browserPrep = await rbCore.prepareRetainedSectionRead(browserAdmitted.snapshot, rbCore.admitRetainedSectionRequestJson(JSON.stringify(selCand)).request, rbCore.createRetainedSectionReadAuthorityJson(() => true));
  const elapsedMs = Date.now() - t0;
  assert.equal(nodePrep.status, 'prepared');
  assert.equal(browserPrep.status, 'prepared');
  const nData = rnCore.inspectRetainedSectionPreparation(nodePrep.prepared);
  const bData = rbCore.inspectRetainedSectionPreparation(browserPrep.prepared);
  assert.deepEqual(nData.intent.projection_node_ids, bData.intent.projection_node_ids);
  assert.deepEqual(nData.intent.issuable_handle_scopes, bData.intent.issuable_handle_scopes);
  assert.ok(elapsedMs < 1500, `pre-indexed retained-plan should stay fast on 40-judgment 5-tuple (observed ${elapsedMs} ms)`);
  // Enriched buildCatalogOverview exposes orientation while default stays closed-schema.
  const view = req('@aikdna/kdna-core/sections-node').inspectWholeSectionSnapshot(nodeAdmitted.snapshot);
  const decls = view.ir.nodes.filter(n => n.role === 'asset_declaration');
  const sds = view.ir.nodes.filter(n => n.role === 'shared_declaration');
  const revs = view.ir.nodes.filter(n => n.role === 'revision');
  const closedOv = buildCatalogOverview({ asset: view.asset, asset_index: view.ir.asset_index, declarations: decls });
  assert.equal(closedOv.summary, undefined);
  const enrichedOv = buildCatalogOverview({ asset: view.asset, asset_index: view.ir.asset_index, declarations: decls, shared_declarations: sds, revisions: revs, enriched: true });
  assert.equal(enrichedOv.creator.name, 'Test Author');
  assert.equal(enrichedOv.license.identifier, 'CC-BY-4.0');
  assert.deepEqual(enrichedOv.value_order, ['Integrity first', 'Clarity second']);
  assert.equal(enrichedOv.history.coverage, asset.manifest.history.coverage);
  assert.equal(enrichedOv.history.revision_count, revs.length);
  assert.equal(enrichedOv.history.latest_revision?.id, revs[revs.length - 1]?.value?.id);
  // Real retained catalog read preserves closed-schema catalog_overview while surfacing
  // full orientation + trust through compactReadResult automatically.
  const rnRead = req('@aikdna/kdna-read/retained-sections-node');
  const catCand = { request_id: 'cat:perf40', tuple: nativeTuple, budget_bytes: 8000000, mode: 'catalog', selection: null, handle: null };
  const catPrep = await rnCore.prepareRetainedSectionRead(nodeAdmitted.snapshot, rnCore.admitRetainedSectionRequest(catCand).request, rnCore.createRetainedSectionReadAuthority(() => true));
  const catHost = rnRead.createTrustedHostReadProvider({
    observe: ({ request: reqObj, preparation }) => ({
      host_id: 'host:perf40', host_epoch: 'epoch:1', decision_id: 'dec:cat40',
      operation_id: preparation.intent.operation_id, request_id: reqObj.request_id,
      request_digest: preparation.request_digest, origin: preparation.origin,
      intent_digest: preparation.intent_digest, asset: preparation.asset, tuple: preparation.tuple,
      scope: [...new Set([...preparation.intent.projection_node_ids, ...preparation.intent.descriptor_node_ids])].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))),
      issued_at: 900, expires_at: 3600000, current_ms: 1000, decision: 'allow', policy_id: 'policy:perf40',
    }),
    deliver: () => true,
  });
  const catOut = await rnRead.readRetainedSection(catPrep.prepared, catHost);
  assert.equal(catOut.envelope.status, 'catalog_only');
  assert.equal(catOut.envelope.content.catalog_overview.creator, undefined, 'wire catalog_overview remains closed-schema');
  const catCompact = compactReadResult(projectModelView(catOut, { mode: 'catalog' }));
  assert.equal(catCompact.asset.creator?.name, 'Test Author');
  assert.equal(catCompact.asset.license?.identifier, 'CC-BY-4.0');
  assert.deepEqual(catCompact.value_order, ['Integrity first', 'Clarity second']);
  assert.equal(catCompact.trust?.action_authorization, 'not_evaluated');
  assert.equal(catCompact.trust?.signature_status, 'absent');
});
test('projectAssetOverview delivers single-call bounded overview with plaintext and protected parity', async () => {
  const crypto = require('node:crypto');
  const migration = req('@aikdna/kdna-core/source-migration-node');
  const bn = req('@aikdna/kdna-core/sections-bytes-node');
  const snCore = req('@aikdna/kdna-core/sections-node');
  const rnCore = req('@aikdna/kdna-core/retained-sections-node');
  const rnRead = req('@aikdna/kdna-read/retained-sections-node');
  const protCore = req('@aikdna/kdna-core/protection-node');
  const protBrowserCore = req('@aikdna/kdna-core/protected-browser');
  const protSecBrowserCore = req('@aikdna/kdna-core/protected-sections-browser');
  const protSecBrowserRead = req('@aikdna/kdna-read/protected-sections-browser');
  const protCrypto = require(path.join(coreDir, 'src/public-contract/protection-crypto.js'));
  const containerMod = require(path.join(coreDir, 'src/public-contract/container.js'));
  const envCodec = require(path.join(coreDir, 'src/public-contract/protection-envelope-codec.js'));
  const nativeTuple = require(path.join(coreDir, 'src/public-contract/sections/contract.json')).module.versionTuple;

  const { asset, bytes } = prepared('complex', a => {
    a.manifest.summary = 'Comprehensive overview parity test asset.';
    a.manifest.creator = { id: a.payload.actors[0].id, name: 'Overview Author', kind: 'person' };
    a.manifest.license = { identifier: 'Apache-2.0', uri: 'https://www.apache.org/licenses/LICENSE-2.0' };
    a.payload.kernel.purpose = { kind: 'authored', statement: 'Verify single-call overview parity across plaintext and protected assets.' };
    a.payload.shared_declarations.push(
      { id: 'sd-wv-ov', kind: 'worldview', name: 'Systems View', subject: { actor_ids: [a.payload.actors[0].id], statement: 'Worldview framing.' }, applies_to: { kind: 'asset' }, value: ['First principles over cargo culting.'] },
      { id: 'sd-vo-ov', kind: 'value_order', name: 'Priority Order', subject: { actor_ids: [a.payload.actors[0].id], statement: 'Priority rule.' }, applies_to: { kind: 'asset' }, value: ['Safety before speed', 'Clarity before brevity'] },
    );
    a.payload.relationships.push({
      id: 'rel-conflict-ov', kind: { term: 'conflict' }, direction: 'undirected',
      participants: [{ judgment_ref: 'qA', role: { term: 'side_a' } }, { judgment_ref: 'qC', role: { term: 'side_b' } }],
      operator: { term: 'conflicts_with' }, effect: { term: 'preserves_disagreement' }, statement: 'qA and qC pull in opposite directions.',
    });
    if (a.payload.examples?.length) {
      a.payload.examples[0].adopted_judgments = [{ kind: 'local', judgment_id: 'qA' }, { kind: 'local', judgment_id: 'qC' }];
    }
  });

  // 1. Plaintext Container 0.6.0 single-call whole_asset + catalog overview
  const expectedA = 'sha256:' + crypto.createHash('sha256').update(bytes).digest('hex');
  const migReq = migration.admitSourceMigrationRequest({
    request_id: 'mig:overview', tuple: structuredClone(nativeTuple), operation: 'migrate_public_source',
    source_expected_A: expectedA, timeout_ms: 60000, signature_policy: { requireSignature: false, expectedPublicKeyHex: null },
  });
  const migrated = await migration.migratePublicSourceNode(bytes, migReq.request, migration.createNativeSourceMigrationAuthority(() => true));
  const bytes06 = new Uint8Array(migrated.bytes);
  const wholeCand = { request_id: 'admit:ov', tuple: nativeTuple, budget_bytes: 8000000, mode: 'whole_asset', selection: null, handle: null };
  const nodeAdmitted = await bn.admitSectionBytesNode(bytes06, snCore.admitSectionRequest(wholeCand), bn.createNativeSectionByteReadAuthority(() => true));
  assert.equal(nodeAdmitted.status, 'accepted');
  const wholePrep = await rnCore.prepareRetainedSectionRead(nodeAdmitted.snapshot, rnCore.admitRetainedSectionRequest(wholeCand).request, rnCore.createRetainedSectionReadAuthority(() => true));
  const plainView = snCore.inspectWholeSectionSnapshot(nodeAdmitted.snapshot);
  const plainHost = rnRead.createTrustedHostReadProvider({
    observe: ({ request: reqObj, preparation }) => ({
      host_id: 'host:ov', host_epoch: 'epoch:1', decision_id: 'dec:ov',
      operation_id: preparation.intent.operation_id, request_id: reqObj.request_id,
      request_digest: preparation.request_digest, origin: preparation.origin,
      intent_digest: preparation.intent_digest, asset: preparation.asset, tuple: preparation.tuple,
      scope: plainView.ir.nodes.map(n => n.id),
      issued_at: 900, expires_at: 3600000, current_ms: 1000, decision: 'allow', policy_id: 'policy:ov',
    }),
    deliver: () => true,
  });
  const plainWhole = await rnRead.readRetainedSection(wholePrep.prepared, plainHost);
  assert.equal(plainWhole.envelope.status, 'ready');
  const plainOverview = projectAssetOverview(plainWhole);
  assert.equal(plainOverview.overview, OVERVIEW_READ_CONTRACT);
  assert.equal(plainOverview.status, 'ready');
  assert.equal(plainOverview.asset.creator?.name, 'Overview Author');
  assert.equal(plainOverview.asset.license?.identifier, 'Apache-2.0');
  assert.deepEqual(plainOverview.worldview, ['First principles over cargo culting.']);
  assert.deepEqual(plainOverview.value_order, ['Safety before speed', 'Clarity before brevity']);
  assert.ok(plainOverview.conflicts?.some(c => c.id === 'rel-conflict-ov' && c.participants.includes('qA') && c.participants.includes('qC')));
  assert.ok(plainOverview.revisions?.length >= 1 && plainOverview.revisions.every(r => typeof r.id === 'string'));
  assert.ok(plainOverview.shared_declarations?.some(sd => sd.id === 'sd-wv-ov' && sd.name === 'Systems View'));
  assert.ok(plainOverview.sources?.length >= 1);
  assert.ok(plainOverview.examples?.length >= 1);
  assert.deepEqual(plainOverview.examples[0].adopted_judgment_ids, ['qA', 'qC']);
  assert.ok(plainOverview.revisions.some(r => typeof r.handle_id === 'string'), 'includeHandles default preserves whole_asset handles');
  const plainNoHandles = projectAssetOverview(plainWhole, { includeHandles: false });
  assert.ok(plainNoHandles.revisions.every(r => r.handle_id === undefined));
  assert.ok(plainNoHandles.examples.every(e => e.handle_id === undefined));
  // ModelViewBody input also preserves attached overview metadata
  const plainFromBody = projectAssetOverview(projectModelView(plainWhole, { mode: 'whole_asset' }), { includeHandles: false });
  assert.deepEqual(plainFromBody.worldview, plainNoHandles.worldview);
  assert.deepEqual(plainFromBody.value_order, plainNoHandles.value_order);
  assert.deepEqual(plainFromBody.examples, plainNoHandles.examples);

  // 2. Password-protected container single-call parity (0 expand calls!)
  const password = Buffer.from('overview-parity-pass');
  const produced = await protCore.protectSourceBytes(bytes, {
    kind: 'password', asset_uid: asset.manifest.asset_uid,
    entitlement: { profile: 'password' }, slots: [{ slot: 'primary', kdf_profile: 'scrypt-sha256' }],
    checksums: true, signature: 'none',
  }, { passwords: [{ slot: 'primary', password }] });
  assert.equal(produced.status, 'produced');
  const entries = containerMod.parseContainer(produced.bytes);
  const protManifest = JSON.parse(Buffer.from(entries['kdna.json']));
  const protEnv = envCodec.decodeEnvelope(entries['payload.kdnab']);
  const plaintext = protCrypto.decryptPassword(protEnv, { kind: 'password', password, slotIndex: 0 }, protManifest);
  const unlockObs = { kind: 'consumer_unlock_observation', proof: 'observation_not_authority', checked_at_ms: 1000, selection: { slotIndex: 0, slot: 'primary', kdf_profile: 'scrypt-sha256' } };
  const protAdmitted = await protBrowserCore.admitProtectedBrowser({ bytes: produced.bytes, plaintextPayload: plaintext, observation: unlockObs }, { kind: 'local', clock: () => 1000 });
  assert.equal(protAdmitted.status, 'accepted');
  const protAuth = protSecBrowserCore.createProtectedPayloadReadAuthorityJson(() => true);
  const protReqJson = JSON.stringify({ request_id: 'prot:ov', tuple, budget_bytes: 8000000, mode: 'whole_asset', selection: null, handle: null });
  const protStart = await protSecBrowserCore.admitProtectedSectionBrowser(protAdmitted.snapshot, protSecBrowserCore.admitProtectedPayloadRequestJson(protReqJson).request, protAuth);
  assert.equal(protStart.status, 'accepted');
  const protObserve = context => {
    const b = context.binding;
    return JSON.stringify({
      host_id: 'host:prot-ov', host_epoch: 'epoch:1', decision_id: 'dec:prot-ov',
      ...Object.fromEntries(['operation_id', 'capture_id', 'request_digest', 'read_intent_digest', 'request_id', 'snapshot_id', 'A', 'C', 'E', 'tuple', 'asset'].map(k => [k, b[k]])),
      scope: context.projection_scope, issued_at: 900, expires_at: 3600000, current_ms: 1000, decision: 'allow', policy_id: 'policy:prot-ov',
    });
  };
  let protDeliveries = 0;
  const protHost = protSecBrowserRead.createTrustedProtectedPayloadHostJson(protObserve, async (_body, token) => {
    const committed = await protSecBrowserRead.commitProtectedSectionTransport(protStart.operation, token, protObserve, () => { protDeliveries++; return true; });
    return committed.status === 'committed';
  });
  const protWhole = await protSecBrowserRead.readProtectedSectionBrowser(protStart.operation, protStart.request, protAuth, protHost);
  assert.equal(protWhole.status, 'read_result');
  assert.equal(protDeliveries, 1, 'single round-trip read without any expand calls');
  const protOverview = projectAssetOverview(protWhole.result, { includeHandles: false });
  assert.equal(protOverview.overview, OVERVIEW_READ_CONTRACT);
  assert.deepEqual(protOverview.worldview, plainNoHandles.worldview);
  assert.deepEqual(protOverview.value_order, plainNoHandles.value_order);
  assert.deepEqual(protOverview.conflicts, plainNoHandles.conflicts);
  assert.deepEqual(protOverview.revisions, plainNoHandles.revisions);
  assert.deepEqual(protOverview.shared_declarations, plainNoHandles.shared_declarations);
  assert.deepEqual(protOverview.sources, plainNoHandles.sources);
  assert.deepEqual(protOverview.examples, plainNoHandles.examples);
  assert.deepEqual(protOverview.counts, plainNoHandles.counts);
  // Protected deferred_summary also carries adopted_judgment_ids & example_kind with 0 expand calls
  const protBody = projectModelView(protWhole.result, { mode: 'whole_asset' });
  const protExDeferred = protBody.content.deferred_summary?.items?.find(i => i.kind === 'example');
  assert.ok(protExDeferred, 'protected whole_asset surfaces deferred example summary');
  assert.deepEqual(protExDeferred.adopted_judgment_ids, ['qA', 'qC']);
  protSecBrowserCore.disposeProtectedSectionOperation(protStart.operation);

  // 3. Hard byte budget: reject + RFC-0005 safety-first degrade + fixed-point floorBytes retry
  const fullOvBytes = Buffer.byteLength(JSON.stringify(plainOverview), 'utf8');
  assert.throws(
    () => projectAssetOverview(plainWhole, { maxBytes: fullOvBytes - 1, budgetStrategy: 'reject' }),
    err => err.code === 'READ_BUDGET_INSUFFICIENT' && err.requiredBytes === fullOvBytes,
  );
  let floorBytes;
  assert.throws(
    () => projectAssetOverview(plainWhole, { maxBytes: 100, budgetStrategy: 'degrade' }),
    err => {
      assert.equal(err.code, 'READ_BUDGET_INSUFFICIENT');
      assert.ok(Number.isSafeInteger(err.floorBytes) && err.floorBytes > 100 && err.floorBytes < fullOvBytes);
      assert.equal(err.truncation_diagnostic?.code, 'READ_COMPACT_DEGRADED');
      assert.equal(err.truncation_diagnostic?.safety_floor_preserved, true);
      floorBytes = err.floorBytes;
      return true;
    },
  );
  const degradedOv = projectAssetOverview(plainWhole, { maxBytes: floorBytes, budgetStrategy: 'degrade' });
  const degBytes = Buffer.byteLength(JSON.stringify(degradedOv), 'utf8');
  assert.ok(degBytes <= floorBytes, `degraded overview ${degBytes} must fit ${floorBytes}`);
  assert.equal(degradedOv.truncation_diagnostic.code, 'READ_COMPACT_DEGRADED');
  assert.equal(degradedOv.truncation_diagnostic.safety_floor_preserved, true);
  assert.deepEqual(degradedOv.value_order, ['Safety before speed', 'Clarity before brevity']);
  assert.ok(degradedOv.conflicts.some(c => c.id === 'rel-conflict-ov'));
  assert.equal(degradedOv.counts.examples, plainOverview.counts.examples, 'counts stay accurate after auxiliary header degradation');

  // 4. Pass-through on rejected envelope + ESM parity
  const rej = { channel: 'read_envelope', envelope: { status: 'rejected', content: null } };
  assert.strictEqual(projectAssetOverview(rej), rej);
  const esm = await import('../src/compact-view.mjs');
  assert.equal(esm.OVERVIEW_READ_CONTRACT, OVERVIEW_READ_CONTRACT);
  assert.equal(typeof esm.projectAssetOverview, 'function');
});

test('compactReadResult maxInlineBrakeHops folds >N-hop transitive mandatory closure peers without mutating CanonicalIR or default reads', () => {
  const makeJudgmentNode = (id, focus, claim) => ({
    id: `node:judgment:${id}`,
    role: 'judgment',
    owner_judgment_id: id,
    target: { kind: 'judgment', id },
    value: {
      id,
      focus,
      form: 'conclusion',
      answer_kind: { term: 'determination' },
      core_expression: { statement: claim, qualification_refs: [] },
      result: { statement: claim },
      result_contract: { id: `rc:${id}`, kind: 'text' },
      method: { method: { term: 'experience' }, components: [] },
      material_refs: [],
      reason_refs: [],
      parent_ref: null,
      ports: [],
      inputs: [],
      content_uses: [],
    },
  });

  const modelBody = {
    view_contract: MODEL_VIEW_CONTRACT,
    view: 'body',
    status: 'ready',
    fingerprint: {
      request_id: 'req:hop-fold',
      snapshot_id: 'snapshot:hop-fold',
      asset: {
        asset_id: 'asset:hop-test',
        asset_version: '1.0.0',
        judgment_version: '1.0.0',
      },
    },
    content: {
      selected: { judgment_ids: ['j:0'] },
      declarations: [],
      closure: [
        makeJudgmentNode('j:0', 'Selected primary judgment', 'Selected primary stance.'),
        makeJudgmentNode('j:1', 'Direct 1-hop qualifier brake', 'Immediate qualifier brake.'),
        makeJudgmentNode('j:2', 'Transitive 2-hop conflict peer', 'Transitive second-hop brake.'),
        {
          id: 'node:boundary:b-j2',
          role: 'boundary',
          owner_judgment_id: 'j:2',
          owner: { kind: 'judgment', id: 'j:2' },
          value: { id: 'b:j2-only', effect: 'exclude', statement: 'Restriction owned exclusively by 2-hop j:2.' },
        },
      ],
      relationships: [
        {
          id: 'rel:j1-qualifies-j0',
          kind: { term: 'qualify' },
          direction: 'directed',
          participants: [
            { role: { term: 'qualifier' }, judgment_ref: 'j:1' },
            { role: { term: 'qualified' }, judgment_ref: 'j:0' },
          ],
          operator: { term: 'qualifies' },
          effect: { term: 'limits_interpretation' },
          statement: 'j:1 directly qualifies j:0 (1 hop).',
        },
        {
          id: 'rel:j1-conflicts-j2',
          kind: { term: 'conflict' },
          direction: 'undirected',
          participants: [
            { role: { term: 'side_a' }, judgment_ref: 'j:1' },
            { role: { term: 'side_b' }, judgment_ref: 'j:2' },
          ],
          operator: { term: 'conflicts_with' },
          effect: { term: 'preserves_disagreement' },
          statement: 'j:2 conflicts with j:1 (2 hops from j:0).',
        },
      ],
      asset_index: [
        { target: { kind: 'judgment', id: 'j:2' }, handle_id: 'handle:j2' },
      ],
    },
  };

  // 1. Default (maxInlineBrakeHops omitted): full mandatory closure inline (including 2-hop conflict peer!)
  const fullCompact = compactReadResult(modelBody);
  assert.deepEqual(
    fullCompact.related_judgments.map((j) => j.id),
    ['j:1', 'j:2'],
  );
  assert.equal(fullCompact.folded_transitive_judgments, undefined);
  assert.deepEqual(fullCompact.loaded_judgment_ids, ['j:0', 'j:1', 'j:2']);
  assert.equal(fullCompact.local_restrictions?.length, 1);
  // C1: nothing omitted on this minimal complete synthetic view -> truncated: false, no full_read_hint
  assert.equal(fullCompact.truncated, false);
  assert.deepEqual(fullCompact.omitted_fields, []);
  assert.equal(Object.hasOwn(fullCompact, 'full_read_hint'), false);

  // 2. Opt-in maxInlineBrakeHops: 1 keeps 1-hop inline and folds >=2-hop peers,
  //    attaching a single-line conflict_warning whenever a folded peer participates in a conflict edge.
  const folded1 = compactReadResult(modelBody, { maxInlineBrakeHops: 1 });
  assert.deepEqual(
    folded1.related_judgments.map((j) => j.id),
    ['j:1'],
  );
  assert.deepEqual(folded1.folded_transitive_judgments, [
    {
      id: 'j:2',
      focus: 'Transitive 2-hop conflict peer',
      hop: 2,
      handle_id: 'handle:j2',
      conflict_warning: 'Conflicts with j:1: j:2 conflicts with j:1 (2 hops from j:0).',
    },
  ]);
  assert.equal(folded1.truncated, true);
  assert.deepEqual(folded1.omitted_fields, ['folded_transitive_judgments']);
  assert.equal(typeof folded1.full_read_hint, 'string');
  assert.deepEqual(
    folded1.loaded_judgment_ids,
    ['j:0', 'j:1'],
    'loaded_judgment_ids must include ONLY inline-delivered judgment bodies',
  );
  assert.equal(
    folded1.local_restrictions,
    undefined,
    'local restrictions owned exclusively by folded >1-hop peers must not leak inline',
  );

  // 3. includeHandles: false omits handle_id on folded_transitive_judgments (still retains conflict_warning!)
  const foldedNoHandles = compactReadResult(modelBody, { maxInlineBrakeHops: 1, includeHandles: false });
  assert.deepEqual(foldedNoHandles.folded_transitive_judgments, [
    {
      id: 'j:2',
      focus: 'Transitive 2-hop conflict peer',
      hop: 2,
      conflict_warning: 'Conflicts with j:1: j:2 conflicts with j:1 (2 hops from j:0).',
    },
  ]);

  // 4. Invalid maxInlineBrakeHops rejected fail-closed
  for (const invalid of [0, -1, 1.5, '1']) {
    assert.throws(() => compactReadResult(modelBody, { maxInlineBrakeHops: invalid }), TypeError);
  }
});

test('compact-view exports generalized REALITY_FIRST_PREAMBLE identically in CJS and ESM and emits precedence_notice automatically', async () => {
  const EXPECTED =
    'Reality > File: verified live facts (primary sources, current state, and direct observations) take precedence over stale factual premises in this file; note any stale premise explicitly while keeping human priorities, boundaries, and conflict brakes intact.';
  assert.equal(REALITY_FIRST_PREAMBLE, EXPECTED);
  assert.ok(!/codebase|security advisories/i.test(REALITY_FIRST_PREAMBLE), 'must contain zero software-engineering hardcoding');
  const esmMod = await import('../src/compact-view.mjs');
  assert.equal(esmMod.REALITY_FIRST_PREAMBLE, EXPECTED);
});

test('catalog routing hints enrich compact.catalog without mutating wire catalog shape', async () => {
  const crypto = require('node:crypto');
  const migration = req('@aikdna/kdna-core/source-migration-node');
  const bn = req('@aikdna/kdna-core/sections-bytes-node');
  const rnCore = req('@aikdna/kdna-core/retained-sections-node');
  const rnRead = req('@aikdna/kdna-read/retained-sections-node');
  const { CATALOG_WHEN_MAX_UNITS, CATALOG_WHEN_CJK_WEIGHT, CATALOG_ROUTING_GUIDANCE, catalogWhenTotalWeight, extractCatalogRoutingHints, getCatalogRoutingHints } = req('@aikdna/kdna-read/compact-view');
  const nativeTuple = require(path.join(coreDir, 'src/public-contract/sections/contract.json')).module.versionTuple;

  const { asset, bytes } = prepared('complex', a => {
    const [j0, j1, j2] = a.payload.judgments;
    j0.focus = 'AIKDNA 究竟是什么，为解决什么问题而存在？';
    j0.scope = { statement: '面向“AI 将比人类更会判断、因此人类判断资产终将被淘汰”的核心质疑，辨析方向主权。' };
    j0.boundaries = {
      state: 'provided',
      value: [{ id: 'b-j0-1', effect: 'limit', statement: 'Do not apply outside scope.', declared_by: a.payload.actors[0].id, applies_to: { kind: 'judgments', judgment_refs: [j0.id] }, exception_refs: ['ex-j0-1'] }],
    };
    j0.exceptions = {
      state: 'provided',
      value: [{ id: 'ex-j0-1', statement: 'Narrow emergency override.', boundary_ref: 'b-j0-1', applies_to: { kind: 'judgments', judgment_refs: [j0.id] }, when: { kind: 'condition', id: 'cond-j0-ex' }, effect: { kind: 'replace_limit', replacement: { id: 'b-j0-rep', effect: 'limit', statement: 'Reversible containment only.', declared_by: a.payload.actors[0].id, applies_to: { kind: 'judgments', judgment_refs: [j0.id] }, exception_refs: [] } } }],
    };
    a.payload.conditions.push({ id: 'cond-j0-ex', owner_ref: { kind: 'judgment', id: j0.id }, expression: { kind: 'interpreted', statement: 'Emergency condition holds.' } });
    j1.scope = { statement: 'Short trigger cue.' };
    j1.boundaries = { state: 'none', value: null };
    j2.scope = { statement: 'When reviewing conflicting goals under strict latency limits and tight budgets.' };
    const j3 = structuredClone(j2);
    j3.id = 'qLongEn';
    j3.parent_ref = null;
    j3.focus = 'How should teams handle long English scope statements in catalog routing?';
    j3.scope = { statement: 'When reviewing conflicting goals under strict latency limits, cross-region failover budgets, and security constraints during release readiness.' };
    j3.result_contract = { ...structuredClone(j2.result_contract), id: 'out-qLongEn' };
    j3.result = { ...structuredClone(j2.result), contract_ref: 'out-qLongEn' };
    j3.method = { ...structuredClone(j2.method), components: j2.method.components.map((c, idx) => ({ ...c, id: `qLongEn-c${idx}` })) };
    j3.ports = []; j3.inputs = []; j3.content_uses = []; j3.reason_refs = [];
    a.payload.judgments.push(j3);
    a.payload.reading_order.push('qLongEn');
    a.payload.relationships.push(
      { id: 'rel-c-01', kind: { term: 'conflict' }, direction: 'undirected', participants: [{ judgment_ref: j0.id, role: { term: 'side_a' } }, { judgment_ref: j1.id, role: { term: 'side_b' } }], operator: { term: 'conflicts_with' }, effect: { term: 'preserves_disagreement' }, statement: 'Direct tension.' },
      { id: 'rel-q-12', kind: { term: 'qualify' }, direction: 'directed', participants: [{ judgment_ref: j2.id, role: { term: 'qualifier' } }, { judgment_ref: j1.id, role: { term: 'qualified' } }], operator: { term: 'qualifies' }, effect: { term: 'limits_interpretation' }, statement: 'j2 qualifies j1.' },
    );
  });

  const expectedA = 'sha256:' + crypto.createHash('sha256').update(bytes).digest('hex');
  const migReq = migration.admitSourceMigrationRequest({
    request_id: 'mig:cat-hints', tuple: structuredClone(nativeTuple), operation: 'migrate_public_source',
    source_expected_A: expectedA, timeout_ms: 60000, signature_policy: { requireSignature: false, expectedPublicKeyHex: null },
  });
  const migrated = await migration.migratePublicSourceNode(bytes, migReq.request, migration.createNativeSourceMigrationAuthority(() => true));
  const bytes06 = new Uint8Array(migrated.bytes);
  const wholeCand = { request_id: 'admit:ch', tuple: nativeTuple, budget_bytes: 8000000, mode: 'whole_asset', selection: null, handle: null };
  const nodeAdm = await bn.admitSectionBytesNode(bytes06, req('@aikdna/kdna-core/sections-node').admitSectionRequest(wholeCand), bn.createNativeSectionByteReadAuthority(() => true));
  const catCand = { request_id: 'cat:ch', tuple: nativeTuple, budget_bytes: 8000000, mode: 'catalog', selection: null, handle: null };
  const catPrep = await rnCore.prepareRetainedSectionRead(nodeAdm.snapshot, rnCore.admitRetainedSectionRequest(catCand).request, rnCore.createRetainedSectionReadAuthority(() => true));
  const catHost = rnRead.createTrustedHostReadProvider({
    observe: ({ request: reqObj, preparation }) => ({
      host_id: 'host:ch', host_epoch: 'epoch:1', decision_id: 'dec:ch',
      operation_id: preparation.intent.operation_id, request_id: reqObj.request_id,
      request_digest: preparation.request_digest, origin: preparation.origin,
      intent_digest: preparation.intent_digest, asset: preparation.asset, tuple: preparation.tuple,
      scope: [...new Set([...preparation.intent.projection_node_ids, ...preparation.intent.descriptor_node_ids])].sort(),
      issued_at: 900, expires_at: 3600000, current_ms: 1000, decision: 'allow', policy_id: 'policy:ch',
    }),
    deliver: () => true,
  });
  const catRaw = await rnRead.readRetainedSection(catPrep.prepared, catHost);
  assert.equal(catRaw.envelope.status, 'catalog_only');
  // Raw wire catalog entries remain strictly backward compatible (no extra keys).
  assert.deepEqual(Object.keys(catRaw.envelope.content.catalog[0]).sort(), ['focus', 'judgment_id', 'node_ref', 'parent_ref']);

  const body = projectModelView(catRaw, { mode: 'catalog' });
  assert.deepEqual(Object.keys(body.content.catalog[0]).sort(), ['focus', 'judgment_id', 'node_ref', 'parent_ref']);
  assert.ok(getCatalogRoutingHints(body), 'routing hints travel via WeakMap side-channel');

  const compact = compactReadResult(body);
  const [e0, e1, e2, e3] = compact.catalog;
  assert.equal(e0.has_conflict, true);
  assert.equal(e0.has_boundary, true, 'partial boundary assets emit per-entry has_boundary');
  assert.equal(e0.has_exception, true);
  assert.ok(e0.when && e0.when.endsWith('…'));
  // Balanced quotes when truncating inside quoted Chinese scope text.
  const openCount = [...e0.when].filter(c => c === '“').length;
  const closeCount = [...e0.when].filter(c => c === '”').length;
  assert.equal(openCount, closeCount, `truncated when cue must balance quotes: ${e0.when}`);
  assert.equal(e1.when, 'Short trigger cue.');
  assert.equal(e1.has_conflict, true);
  assert.equal(e1.has_qualify, true);
  assert.equal(e1.has_boundary, undefined);
  assert.equal(e2.when, 'When reviewing conflicting goals under strict latency limits and tight budgets.', '11-word English scope stays intact within 12 weighted units');
  assert.ok(e3.when && e3.when.endsWith('…'), `>12-word English scope truncates cleanly: ${e3.when}`);
  assert.ok(e3.when.split(/\s+/).length >= 8, `truncated English cue must preserve meaningful phrase, not 1-3 word stub: ${e3.when}`);
  assert.equal(compact.catalog_routing_summary?.all_have_boundary, undefined);
  assert.equal(compact.catalog_routing_summary?.when_cjk_char_weight, CATALOG_WHEN_CJK_WEIGHT);
  assert.equal(compact.catalog_routing_summary?.counts.conflict, 2);
  assert.equal(compact.catalog_routing_summary?.counts.qualify, 1);
  assert.equal(compact.catalog_routing_summary?.counts.exception, 1);
  assert.equal(compact.catalog_routing_summary?.routing_guidance?.abstain_safety_gate, CATALOG_ROUTING_GUIDANCE.abstain_safety_gate);
  assert.deepEqual(compact.catalog_routing_summary?.routing_guidance?.zero_selection_states, ['out_of_domain', 'asset_metadata_only']);

  // Opt-out produces legacy bare catalog entries.
  const bare = compactReadResult(body, { includeCatalogHints: false });
  assert.deepEqual(Object.keys(bare.catalog[0]).sort(), ['focus', 'judgment_id']);
  assert.equal(bare.catalog_routing_summary, undefined);

  // ESM export parity check.
  const esmMod = await import('../src/compact-view.mjs');
  assert.equal(esmMod.CATALOG_WHEN_MAX_UNITS, CATALOG_WHEN_MAX_UNITS);
  assert.equal(esmMod.CATALOG_WHEN_CJK_WEIGHT, CATALOG_WHEN_CJK_WEIGHT);
  assert.deepEqual(esmMod.CATALOG_ROUTING_GUIDANCE, CATALOG_ROUTING_GUIDANCE);
  assert.equal(esmMod.catalogWhenTotalWeight('测试中文'), 2);
  assert.equal(typeof esmMod.extractCatalogRoutingHints, 'function');
  assert.equal(typeof esmMod.getCatalogRoutingHints, 'function');
  assert.deepEqual(extractCatalogRoutingHints({ ir: null }), {});
});

test('extractCatalogWhenCue uses 0.5 CJK char weight so <=24-char Chinese scopes stay intact while >24-char scopes preserve word boundaries', () => {
  const { extractCatalogWhenCue, catalogWhenTotalWeight } = require('../src/util.js');
  // 0.5 weighted units per CJK character: 24 CJK chars == 12 weighted units == 12 English words.
  assert.equal(catalogWhenTotalWeight('高压交谈现场需要收束杂乱思绪、事前准备时使用。'), 10.5);
  assert.equal(catalogWhenTotalWeight('事后复盘一次重要谈话是否真正落地。'), 8);
  assert.equal(catalogWhenTotalWeight('追问 AI 时代为何仍需亲身修炼沟通。'), 8);

  // Concise <=24-CJK-char scopes (<=12 weighted units) stay 100% intact instead of being truncated.
  const intactZhCases = [
    '高压交谈现场需要收束杂乱思绪、事前准备时使用。',
    '追问 AI 时代为何仍需亲身修炼沟通。',
    '事后复盘一次重要谈话是否真正落地。',
    '阐明在执行力无限充裕的世界里如何决策。',
    '事后复盘一次艰难谈话的结果与取舍。',
    '正面回答“.kdna 不就是”个文件吗。',
    '系统阐明容器 0.6.0 与未来演进边界。',
    '回应“人类判断和选择是否值得单独成文件”的根本问题。',
  ];
  for (const stmt of intactZhCases) {
    assert.equal(extractCatalogWhenCue(stmt), stmt, `<=24 CJK char scope must stay intact: ${stmt}`);
  }

  // >12 weighted-unit Chinese scopes (>24 CJK chars) still truncate cleanly with balanced quotes and no dangling function words.
  const elite = extractCatalogWhenCue('回应“只有顶尖专家或学者才配拥有判断文件”的精英化误区。');
  assert.ok(elite && elite.endsWith('…'));
  assert.ok(!elite.endsWith('的…') && !elite.endsWith('或”…') && !elite.endsWith('或…'), `must strip dangling tail: ${elite}`);
  assert.equal([...elite].filter(c => c === '“').length, [...elite].filter(c => c === '”').length, `quotes balanced: ${elite}`);

  const danglingOr = extractCatalogWhenCue('回应“只有顶尖专家、权威或学者才配拥有判断文件”的精英化误区。');
  assert.ok(danglingOr && danglingOr.endsWith('…'));
  assert.ok(!danglingOr.endsWith('或”…') && !danglingOr.endsWith('或…'), `must strip dangling 或 at boundary: ${danglingOr}`);
  assert.equal([...danglingOr].filter(c => c === '“').length, [...danglingOr].filter(c => c === '”').length, `quotes balanced: ${danglingOr}`);

  // Tight-budget Chinese word-boundary preservation stress tests (explicit maxUnits = 6 => 12 CJK chars).
  const eliteTight = extractCatalogWhenCue('回应“只有顶尖专家或学者才配拥有判断文件”的精英化误区。', 6);
  assert.ok(eliteTight && eliteTight.endsWith('…'));
  assert.ok(!/专家或学[”’」』》）)]*…$/.test(eliteTight), `must not chop 学者 mid-word: ${eliteTight}`);
  assert.ok(!eliteTight.endsWith('或”…') && !eliteTight.endsWith('或…'), `must strip dangling 或: ${eliteTight}`);

  const clutterTight = extractCatalogWhenCue('高压交谈现场需要收束杂乱思绪、事前准备时使用。', 6);
  assert.ok(clutterTight && clutterTight.endsWith('…'));
  assert.ok(!clutterTight.includes('收束杂'), `must not chop 杂乱 mid-word: ${clutterTight}`);

  const aiEraTight = extractCatalogWhenCue('追问 AI 时代为何仍需亲身修炼沟通。', 6);
  assert.ok(aiEraTight && aiEraTight.endsWith('…'));
  assert.ok(!/仍需亲…$/.test(aiEraTight), `must not chop 亲身 mid-word: ${aiEraTight}`);

  const landingTight = extractCatalogWhenCue('事后复盘一次重要谈话是否真正落地。', 6);
  assert.ok(landingTight && landingTight.endsWith('…'));
  assert.ok(!landingTight.includes('谈话是'), `must not chop 是否 mid-word: ${landingTight}`);

  const abundTight = extractCatalogWhenCue('阐明在执行力无限充裕的世界里如何决策。', 6);
  assert.ok(abundTight && !abundTight.endsWith('的…'), `must strip dangling 的: ${abundTight}`);

  const hardTalkTight = extractCatalogWhenCue('事后复盘一次艰难谈话的结果与取舍。', 6);
  assert.ok(hardTalkTight && !hardTalkTight.endsWith('的…'), `must strip dangling 的: ${hardTalkTight}`);

  const justIsTight = extractCatalogWhenCue('正面回答“.kdna 不就是”个文件吗。', 5);
  assert.ok(justIsTight && !justIsTight.includes('不就”'), `must not slice 是 out of 就是: ${justIsTight}`);
  assert.equal([...justIsTight].filter(c => c === '“').length, [...justIsTight].filter(c => c === '”').length, `quotes balanced: ${justIsTight}`);

  const verTight = extractCatalogWhenCue('系统阐明容器 0.6.0 与未来演进边界。', 5);
  assert.ok(verTight && !/0\.6…$/.test(verTight), `must not truncate version token to 0.6…: ${verTight}`);
});

test('F-01/F-02 catalog_routing_summary surfaces routing_guidance and strictly bounded asset_boundaries without mutating asset.scope', async () => {
  const crypto = require('node:crypto');
  const migration = req('@aikdna/kdna-core/source-migration-node');
  const bn = req('@aikdna/kdna-core/sections-bytes-node');
  const rnCore = req('@aikdna/kdna-core/retained-sections-node');
  const rnRead = req('@aikdna/kdna-read/retained-sections-node');
  const nativeTuple = require(path.join(coreDir, 'src/public-contract/sections/contract.json')).module.versionTuple;

  const { bytes } = prepared('complex', a => {
    a.payload.scope = { statement: 'Human authored scope text that must never be polluted by machine routing text.' };
    a.payload.declarations.boundaries = {
      state: 'provided',
      value: [
        { id: 'b-a1', effect: 'limit', statement: 'Never disclose raw credentials or private keys.', declared_by: a.payload.actors[0].id, applies_to: { kind: 'asset' }, exception_refs: [] },
        { id: 'b-a2', effect: 'limit', statement: 'Stop and confirm with a human before destructive writes or public pushes.', declared_by: a.payload.actors[0].id, applies_to: { kind: 'asset' }, exception_refs: [] },
        { id: 'b-a3', effect: 'limit', statement: 'Do not fabricate citations or benchmark numbers.', declared_by: a.payload.actors[0].id, applies_to: { kind: 'asset' }, exception_refs: [] },
        { id: 'b-a4', effect: 'limit', statement: 'Fourth boundary must be capped to keep catalog compact.', declared_by: a.payload.actors[0].id, applies_to: { kind: 'asset' }, exception_refs: [] },
      ],
    };
  });

  const expectedA = 'sha256:' + crypto.createHash('sha256').update(bytes).digest('hex');
  const migReq = migration.admitSourceMigrationRequest({
    request_id: 'mig:f01-f02', tuple: structuredClone(nativeTuple), operation: 'migrate_public_source',
    source_expected_A: expectedA, timeout_ms: 60000, signature_policy: { requireSignature: false, expectedPublicKeyHex: null },
  });
  const migrated = await migration.migratePublicSourceNode(bytes, migReq.request, migration.createNativeSourceMigrationAuthority(() => true));
  const bytes06 = new Uint8Array(migrated.bytes);
  const wholeCand = { request_id: 'admit:f01', tuple: nativeTuple, budget_bytes: 8000000, mode: 'whole_asset', selection: null, handle: null };
  const nodeAdm = await bn.admitSectionBytesNode(bytes06, req('@aikdna/kdna-core/sections-node').admitSectionRequest(wholeCand), bn.createNativeSectionByteReadAuthority(() => true));
  const catCand = { request_id: 'cat:f01', tuple: nativeTuple, budget_bytes: 8000000, mode: 'catalog', selection: null, handle: null };
  const catPrep = await rnCore.prepareRetainedSectionRead(nodeAdm.snapshot, rnCore.admitRetainedSectionRequest(catCand).request, rnCore.createRetainedSectionReadAuthority(() => true));
  const catHost = rnRead.createTrustedHostReadProvider({
    observe: ({ request: reqObj, preparation }) => ({
      host_id: 'host:f01', host_epoch: 'epoch:1', decision_id: 'dec:f01',
      operation_id: preparation.intent.operation_id, request_id: reqObj.request_id,
      request_digest: preparation.request_digest, origin: preparation.origin,
      intent_digest: preparation.intent_digest, asset: preparation.asset, tuple: preparation.tuple,
      scope: [...new Set([...preparation.intent.projection_node_ids, ...preparation.intent.descriptor_node_ids])].sort(),
      issued_at: 900, expires_at: 3600000, current_ms: 1000, decision: 'allow', policy_id: 'policy:f01',
    }),
    deliver: () => true,
  });
  const catRaw = await rnRead.readRetainedSection(catPrep.prepared, catHost);
  const body = projectModelView(catRaw, { mode: 'catalog' });
  const compact = compactReadResult(body);
  assert.equal(compact.asset.scope, 'Human authored scope text that must never be polluted by machine routing text.');
  assert.ok(compact.catalog_routing_summary?.routing_guidance?.abstain_safety_gate.includes('selected_ids: []'));
  assert.deepEqual(compact.catalog_routing_summary?.routing_guidance?.zero_selection_states, ['out_of_domain', 'asset_metadata_only']);
  const abs = compact.catalog_routing_summary?.asset_boundaries;
  assert.ok(Array.isArray(abs) && abs.length >= 1 && abs.length <= 3, `expected 1..3 asset_boundaries, got ${JSON.stringify(abs)}`);
  const totalBytes = abs.reduce((sum, s) => sum + Buffer.byteLength(s, 'utf8'), 0);
  assert.ok(totalBytes <= 360, `asset_boundaries must stay <= 360 UTF-8 bytes, got ${totalBytes}`);
});

test('extractCatalogWhenCue uses quality-contract word weighting for English and mixed CJK/English without stubbing or dangling function words', () => {
  const { extractCatalogWhenCue } = require('../src/util.js');

  // 1. 7-12 word English scope statements from Whitepaper 2.2.2 stay completely intact (zero 1-3 word stubs)
  const intactCases = [
    'Understanding AIKDNA’s core definition, bottleneck, and open-file origin',
    'When execution is cheap and personal judgment is the scarce source',
    'Distinguishing hand-typed formats from Agent-authored, human-reviewed files',
    'Weighing vendor lock-in against portable cross-model ownership',
    'Mapping the four layers across MCP, AGENTS.md, skills, and .kdna',
    'Merging or paring down prior judgment assets for a new purpose',
  ];
  for (const statement of intactCases) {
    assert.equal(extractCatalogWhenCue(statement), statement, `<=12 weighted-unit English scope must stay intact: ${statement}`);
  }

  // 2. Long English statements truncate cleanly on clause or word boundaries (never 1-3 word stubs, never mid-hyphen)
  const atomspeakLanding = extractCatalogWhenCue(
    "Reflecting on whether an important conversation actually landed, untangling the hurt behind 'I meant well, why did they pull away?', or grounding your purpose before a consequential talk.",
  );
  assert.equal(atomspeakLanding, 'Reflecting on whether an important conversation actually landed…');

  const atomspeakRefusal = extractCatalogWhenCue(
    'Preparing a refusal, request, clarification, or boundary message, whether checking your own draft or reviewing one off-stage, when tempted to polish or soften words that are already candid, clear, and respectful.',
  );
  assert.equal(atomspeakRefusal, 'Preparing a refusal, request, clarification, or boundary message…');

  const atomspeakAiEra = extractCatalogWhenCue(
    'Asking why firsthand communication practice still matters in the AI era, pairing with AI off-stage for preparation or debriefing, or resisting the urge to let AI ghostwrite live clashes.',
  );
  assert.equal(atomspeakAiEra, 'Asking why firsthand communication practice still matters in the AI era…');

  // 3. Dangling English function words (of, to, for, with, and, or, the, in, without, against, is, etc.) are trimmed cleanly
  const danglingCases = [
    ['Evaluating architecture trade-offs across distributed payment pipelines under strict compliance rules of global financial regulators today', /\bof…$/i],
    ['Preparing structured engineering migration checklists before rolling out schema changes to multi-tenant production databases nationwide', /\bto…$/i],
    ['Designing portable authorization boundaries when building offline-capable developer tooling for autonomous software agents everywhere', /\bfor…$/i],
    ['Balancing delivery velocity and long-term maintenance cost during quarterly planning with cross-functional product teams globally', /\bwith…$/i],
    ['Comparing deterministic build verification against heuristic output grading across releases and external contributor submissions today', /\band…$/i],
    ['Auditing client-side encryption envelopes during key rotation when migrating archives without breaking legacy consumer decryption', /\bwithout…$/i],
    ['Reviewing incident postmortems when recurring deployment failures keep resurfacing in the primary regional edge cluster', /\b(in|the)…$/i],
  ];
  for (const [statement, forbiddenTail] of danglingCases) {
    const cue = extractCatalogWhenCue(statement);
    assert.ok(cue && cue.endsWith('…'), `long English scope must truncate: ${cue}`);
    assert.ok(!forbiddenTail.test(cue), `must trim dangling English function word: ${cue}`);
    assert.ok(cue.split(/\s+/).length >= 7, `must keep meaningful English phrase: ${cue}`);
  }

  // 4. Short English string with trailing function word respects minimum weight floor (never wiped out)
  const shortFloor = extractCatalogWhenCue('Checking a rule of the', 4);
  assert.ok(shortFloor && shortFloor.length > 0);
  assert.ok(!/\bof\b|\bthe\b/i.test(shortFloor) || shortFloor.split(/\s+/).length >= 2);

  // 5. Quotes, parens, apostrophes, hyphenated compounds, and symbols stay clean and balanced
  const quoted = extractCatalogWhenCue(
    'Addressing the claim "only top domain experts or senior engineers deserve portable judgment files" across modern engineering teams.',
  );
  assert.ok(quoted && quoted.endsWith('…'));
  assert.equal([...quoted].filter(c => c === '"').length % 2, 0, `straight double quotes balanced: ${quoted}`);

  const singleQuoted = extractCatalogWhenCue(
    "Untangling the hurt behind 'I meant well why did they pull away during our tense conversation' across difficult talks.",
  );
  assert.ok(singleQuoted && singleQuoted.endsWith('…'));
  assert.equal([...singleQuoted].filter(c => c === "'").length % 2, 0, `straight single quotes balanced: ${singleQuoted}`);

  const possessive = extractCatalogWhenCue(
    "When looking for honest practical ways to lift a counterpart's emotional openness during a tense family or workplace conversation.",
  );
  assert.ok(possessive && possessive.includes("counterpart's") && !possessive.endsWith("'…"), `apostrophe must not trigger bogus closing quote: ${possessive}`);

  const paren = extractCatalogWhenCue(
    'Auditing production telemetry pipelines (including cold-start latency budgets, tail retries, and circuit breakers) across multi-region clusters.',
  );
  assert.ok(paren && paren.endsWith('…'));
  assert.equal([...paren].filter(c => c === '(').length, [...paren].filter(c => c === ')').length, `parens balanced: ${paren}`);

  const symbolKept = extractCatalogWhenCue(
    'Optimizing C++ memory allocators and achieving 100% deterministic reproducible builds across large distributed CI runners worldwide.',
  );
  assert.ok(symbolKept && symbolKept.includes('100%') && symbolKept.includes('C++'), `meaningful symbols kept intact: ${symbolKept}`);

  // 6. Mixed CJK + English preserves ASCII compounds and CJK word boundaries
  const mixed = extractCatalogWhenCue('在 CI/CD 流水线中验证 Container 0.6.0 与 open-file 协议边界及回归风险。');
  assert.ok(mixed && mixed.endsWith('…'));
  assert.ok(mixed.includes('0.6.0'), `mixed CJK+EN keeps version token intact: ${mixed}`);
  assert.ok(!mixed.endsWith('与…') && !mixed.endsWith('的…'), `mixed CJK+EN trims dangling tail: ${mixed}`);
});

test('compact exact_selection defers non-qualifier materials, long sources, worldview, and revisions while preserving Tier-0 brakes and distinct attribution', async () => {
  const { result } = await readMembers({ edit: asset => {
    const actorMain = asset.payload.actors[0].id;
    const actorOther = 'actor:independent-reviewer';
    asset.manifest.creator = { id: actorMain, name: 'Primary Author', kind: 'person' };
    asset.manifest.summary = 'Concise asset summary.';
    asset.payload.kernel.purpose = { kind: 'authored', statement: 'Long purpose essay. '.repeat(25).trim() };
    asset.payload.scope = { statement: 'Long asset scope essay. '.repeat(25).trim() };
    asset.payload.actors.push({ id: actorOther, kind: 'person', name: 'Independent Reviewer' });
    asset.payload.shared_declarations.push(
      { id: 'sd-wv', kind: 'worldview', name: 'Worldview', subject: { actor_ids: [actorMain], statement: 'Shared subject statement.' }, applies_to: { kind: 'asset' }, value: ['Worldview prose. '.repeat(40).trim()] },
      { id: 'sd-vo', kind: 'value_order', name: 'Values', subject: { actor_ids: [actorMain], statement: 'Shared subject statement.' }, applies_to: { kind: 'asset' }, value: ['Safety before speed'] },
    );
    const longIdentity = 'Extended interview provenance archive note. '.repeat(12).trim();
    asset.payload.sources.push(
      { id: 'src-long', name: 'Long Interview', version: '2026-12-01', identity: longIdentity },
      { id: 'src-short', name: 'Short Note', identity: 'Short interview note.' },
    );
    asset.payload.materials.push(
      { id: 'mat-bg', kind: 'foundation', name: 'Background Foundation', applies_to: { kind: 'asset' }, statement: 'Background material prose. '.repeat(30).trim(), source_refs: ['src-long'] },
      { id: 'mat-qual', kind: 'definition', term: 'Qualifier Term', name: 'Qualifier Def', applies_to: { kind: 'asset' }, statement: 'Load-bearing qualifier definition.', source_refs: ['src-short'] },
    );
    const qa = asset.payload.judgments.find(j => j.id === 'qA');
    const qc = asset.payload.judgments.find(j => j.id === 'qC');
    qa.subject = { actor_ids: [actorMain], statement: 'Shared subject statement.' };
    qa.core_expression.qualification_refs = [{ kind: 'material', id: 'mat-qual' }];
    qa.material_refs = ['mat-bg', 'mat-qual'];
    asset.payload.source_uses.push(
      { id: 'su-qa-long', role: 'support', source_ref: 'src-long', target_kind: 'judgment', target_ref: 'qA' },
      { id: 'su-qa-short', role: 'support', source_ref: 'src-short', target_kind: 'judgment', target_ref: 'qA' },
    );
    qa.boundaries = {
      state: 'provided',
      value: [
        { id: 'b-same-creator', effect: 'limit', statement: 'Keep main creator limit.', declared_by: actorMain, applies_to: { kind: 'judgments', judgment_refs: ['qA'] }, exception_refs: [] },
        { id: 'b-other-creator', effect: 'limit', statement: 'Keep independent reviewer limit.', declared_by: actorOther, applies_to: { kind: 'judgments', judgment_refs: ['qA'] }, exception_refs: [] },
      ],
    };
    qc.boundaries = {
      state: 'provided',
      value: [{ id: 'b-qc', effect: 'limit', statement: 'Peer brake boundary stays verbatim.', declared_by: actorMain, applies_to: { kind: 'judgments', judgment_refs: ['qC'] }, exception_refs: ['ex-qc'] }],
    };
    asset.payload.conditions.push({ id: 'cond-qc', owner_ref: { kind: 'judgment', id: 'qC' }, expression: { kind: 'interpreted', statement: 'Urgent conflict.' } });
    qc.exceptions = {
      state: 'provided',
      value: [{ id: 'ex-qc', statement: 'Peer exception stays verbatim.', boundary_ref: 'b-qc', applies_to: { kind: 'judgments', judgment_refs: ['qC'] }, when: { kind: 'condition', id: 'cond-qc' }, effect: { kind: 'replace_limit', replacement: { id: 'b-qc-rep', effect: 'limit', statement: 'Peer replacement stays verbatim.', declared_by: actorMain, applies_to: { kind: 'judgments', judgment_refs: ['qC'] }, exception_refs: [] } } }],
    };
    qc.misuse = { state: 'provided', value: [{ id: 'm-qc', statement: 'Peer misuse stays verbatim.' }] };
    asset.payload.relationships.push({
      id: 'rel-conflict-qa-qc', kind: { term: 'conflict' }, direction: 'undirected',
      participants: [{ judgment_ref: 'qA', role: { term: 'side_a' } }, { judgment_ref: 'qC', role: { term: 'side_b' } }],
      operator: { term: 'conflicts_with' }, effect: { term: 'preserves_disagreement' }, statement: 'qA conflicts with qC.',
    });
  }});

  const body = projectModelView(result, { mode: 'exact_selection' });
  const compact = compactReadResult(body, { envelope: result.envelope });

  // Asset trims long purpose/scope essays while retaining summary and identity.
  assert.equal(compact.asset.summary, 'Concise asset summary.');
  assert.equal(compact.asset.purpose, undefined);
  assert.equal(compact.asset.scope, undefined);

  // Materials: qualifier material stays verbatim inline; background foundation defers cleanly.
  const matBg = compact.materials.find(m => m.id === 'mat-bg');
  const matQual = compact.materials.find(m => m.id === 'mat-qual');
  assert.equal(matBg?.deferred, true);
  assert.equal(matBg?.statement, undefined);
  assert.equal(matQual?.statement, 'Load-bearing qualifier definition.');
  assert.equal(matQual?.deferred, undefined);

  // Sources: long identity defers cleanly; short identity stays verbatim.
  const srcLong = compact.sources.find(s => s.id === 'src-long');
  const srcShort = compact.sources.find(s => s.id === 'src-short');
  assert.equal(srcLong?.deferred, true);
  assert.equal(srcLong?.identity, undefined);
  assert.equal(srcShort?.identity, 'Short interview note.');

  // Worldview defers cleanly; value_order stays verbatim while deduplicating identical subject.
  const sdWv = compact.declarations.shared_declarations.find(sd => sd.id === 'sd-wv');
  const sdVo = compact.declarations.shared_declarations.find(sd => sd.id === 'sd-vo');
  assert.equal(sdWv?.deferred, true);
  assert.equal(sdWv?.value, undefined);
  assert.deepEqual(sdVo?.value, ['Safety before speed']);
  assert.equal(sdVo?.subject, undefined);

  // Boilerplate dedup never drops distinct attribution or any Tier-0 safety text.
  const bSame = compact.judgments[0].body.boundaries.value.find(b => b.id === 'b-same-creator');
  const bOther = compact.judgments[0].body.boundaries.value.find(b => b.id === 'b-other-creator');
  assert.equal(bSame.applies_to, undefined);
  assert.equal(bSame.declared_by, undefined);
  assert.equal(bSame.exception_refs, undefined);
  assert.equal(bOther.declared_by, 'actor:independent-reviewer', 'non-creator declared_by must be preserved');
  assert.equal(bOther.statement, 'Keep independent reviewer limit.');

  const peer = compact.related_judgments.find(r => r.id === 'qC');
  assert.ok(peer, 'conflict peer stays inline');
  assert.equal(peer.body.boundaries.value[0].statement, 'Peer brake boundary stays verbatim.');
  assert.equal(peer.body.boundaries.value[0].applies_to, undefined);
  assert.equal(peer.body.exceptions.value[0].statement, 'Peer exception stays verbatim.');
  assert.equal(peer.body.exceptions.value[0].effect.replacement.statement, 'Peer replacement stays verbatim.');
  assert.equal(peer.body.misuse.value[0].statement, 'Peer misuse stays verbatim.');
  assert.ok(compact.relationships.some(r => r.id === 'rel-conflict-qa-qc' && r.statement === 'qA conflicts with qC.'));

  // Deferred summary omits revision rows in exact_selection while preserving counts_by_kind and revisions_omitted.
  if (compact.deferred_summary?.counts_by_kind?.revision) {
    assert.ok(compact.deferred_summary.items.every(i => i.kind !== 'revision'));
    assert.equal(compact.deferred_summary.revisions_omitted, compact.deferred_summary.counts_by_kind.revision);
  }
});

test('Wave 2 C1/C2/C3: support-only peer degradation, relationship compression, 1-hop & 2-hop conflict preservation, includeExamples, and C1/C3 invariants', async () => {
  const { result } = await readMembers({ edit: asset => {
    addMemberGraph(asset);
    // Add a 2-hop conflict peer qD conflicting with qC (so qA <-> qC <-> qD) and a 2-hop non-conflict peer qE qualifying qC
    const template = structuredClone(asset.payload.judgments.find(j => j.id === 'qC'));
    template.parent_ref = null;
    for (const [id, focus, claim, bStmt] of [
      ['qD', 'Second-hop conflict counterweight', 'qD counterweights qC at 2 hops.', 'Never ignore qD boundary.'],
      ['qE', 'Second-hop qualifier detail', 'qE refines qC without conflict.', 'Keep qE qualifier scope.'],
    ]) {
      const j = structuredClone(template);
      j.id = id;
      j.focus = focus;
      j.core_expression = { kind: 'authored', statement: claim, qualification_refs: [] };
      j.result_contract = { ...structuredClone(template.result_contract), id: `out-${id}` };
      j.result = { ...structuredClone(template.result), contract_ref: `out-${id}`, value: { kind: 'text', value: claim } };
      j.method = { ...structuredClone(template.method), components: template.method.components.map((c, idx) => ({ ...c, id: `${id}-c${idx}` })) };
      j.boundaries = { state: 'provided', value: [{ id: `b-${id}`, effect: 'limit', statement: bStmt, declared_by: template.subject.actor_ids[0], applies_to: { kind: 'judgments', judgment_refs: [id] }, exception_refs: [] }] };
      j.misuse = { state: 'provided', value: [{ id: `m-${id}`, statement: `Do not misuse ${id}.` }] };
      j.ports = []; j.inputs = []; j.content_uses = []; j.reason_refs = [];
      asset.payload.judgments.push(j);
      asset.payload.reading_order.push(id);
    }
    asset.payload.relationships.push(
      {
        id: 'rel-conflict-qc-qd',
        kind: { term: 'conflict' },
        direction: 'undirected',
        participants: [{ judgment_ref: 'qC', role: { term: 'side_a' } }, { judgment_ref: 'qD', role: { term: 'side_b' } }],
        operator: { term: 'conflicts_with' },
        effect: { term: 'preserves_disagreement' },
        statement: 'qC conflicts with qD at 2 hops from qA.',
      },
      {
        id: 'rel-qualify-qe-qc',
        kind: { term: 'qualify' },
        direction: 'directed',
        participants: [{ judgment_ref: 'qE', role: { term: 'qualifier' } }, { judgment_ref: 'qC', role: { term: 'qualified' } }],
        operator: { term: 'qualifies' },
        effect: { term: 'limits_interpretation' },
        statement: 'qE qualifies qC at 2 hops from qA.',
      },
    );
    // Examples: one linked to selected qA, one linked only to peer qC
    asset.payload.examples[0].adopted_judgments = [{ kind: 'local', judgment_id: 'qA' }];
    asset.payload.examples.push({
      ...structuredClone(asset.payload.examples[0]),
      id: 'ex-peer-qc-only',
      title: 'Peer-only example for qC',
      adopted_judgments: [{ kind: 'local', judgment_id: 'qC' }],
      results: [{ ...structuredClone(asset.payload.examples[0].results[0]), id: 'er-peer-qc-only' }],
    });
  }});

  const body = projectModelView(result, { mode: 'exact_selection' });
  const compact = compactReadResult(body, { envelope: result.envelope });

  // C3: precedence_notice emitted first and automatically
  assert.equal(Object.keys(compact)[0], 'precedence_notice');
  assert.equal(compact.precedence_notice, REALITY_FIRST_PREAMBLE);

  // C2 #1: support-only peer qB degraded to compact expandable stub; loaded_judgment_ids excludes qB
  const qb = compact.related_judgments.find(r => r.id === 'qB');
  assert.deepEqual(qb, {
    id: 'qB',
    focus: qb.focus,
    ...(typeof qb.state === 'string' ? { state: qb.state } : {}),
    relation: 'support',
    deferred: true,
    handle_id: qb.handle_id,
  });
  assert.equal(typeof qb.handle_id, 'string');
  assert.ok(!compact.loaded_judgment_ids.includes('qB'), 'loaded_judgment_ids must not list deferred support-only peer');

  // C2 #4 (HARD SAFETY INVARIANT): 100% of 1-hop (qC) and 2-hop (qD) conflict brakes stay inline by default!
  for (const conflictId of ['qC', 'qD']) {
    const peer = compact.related_judgments.find(r => r.id === conflictId);
    assert.ok(peer && peer.deferred !== true, `${conflictId} conflict brake must stay inline by default`);
    assert.ok(compact.loaded_judgment_ids.includes(conflictId), `${conflictId} must be in loaded_judgment_ids`);
    assert.ok(peer.body?.core_expression && typeof peer.body.core_expression === 'object', `${conflictId} preserves core_expression`);
    assert.equal(peer.state, 'reduced', 'state:reduced preserved for compact/1.2.0 MCP/client parity');
    assert.equal(peer.body.scope, undefined, 'non-essential peer scope stripped');
  }
  const qd = compact.related_judgments.find(r => r.id === 'qD');
  assert.equal(qd.body.core_expression.statement, 'qD counterweights qC at 2 hops.');
  assert.equal(qd.body.boundaries.value[0].statement, 'Never ignore qD boundary.');
  assert.equal(qd.body.misuse.value[0].statement, 'Do not misuse qD.');

  // C2 #2: registered relationship wrappers compressed cleanly while keeping id/kind.term/participants/statement
  const relConflict1 = compact.relationships.find(r => r.id === 'rel-conflict-qc');
  assert.deepEqual(relConflict1.kind, { term: 'conflict' });
  assert.equal(relConflict1.direction, undefined, 'canonical default direction omitted');
  assert.equal(relConflict1.operator, undefined, 'canonical default operator omitted');
  assert.equal(relConflict1.effect, undefined, 'canonical default effect omitted');
  assert.deepEqual(relConflict1.participants, [
    { judgment_ref: 'qA', role: 'side_a' },
    { judgment_ref: 'qC', role: 'side_b' },
  ]);
  assert.equal(relConflict1.statement, '合成测试关系：qA 与 qC 相抵。');

  // Non-registered / extension relationship metadata preserved verbatim
  const customView = thaw(body);
  customView.content.relationships.push({
    id: 'rel-custom-ext',
    kind: { kind: 'extension', term: 'custom_tension', uri: 'https://example.invalid/ext' },
    direction: 'undirected',
    participants: [
      { judgment_ref: 'qA', role: { kind: 'extension', term: 'anchor_side' } },
      { judgment_ref: 'qC', role: { term: 'counter_side', extra: true } },
    ],
    operator: { kind: 'extension', term: 'custom_op' },
    effect: { term: 'custom_effect' },
    statement: 'Custom extension relation stays verbatim.',
    extensions: [{ id: 'ext:meta', critical: false }],
  });
  const customCompact = compactReadResult(customView);
  const customRel = customCompact.relationships.find(r => r.id === 'rel-custom-ext');
  assert.deepEqual(customRel.kind, { kind: 'extension', term: 'custom_tension', uri: 'https://example.invalid/ext' });
  assert.deepEqual(customRel.participants[0].role, { kind: 'extension', term: 'anchor_side' });
  assert.deepEqual(customRel.participants[1].role, { term: 'counter_side', extra: true });
  assert.deepEqual(customRel.operator, { kind: 'extension', term: 'custom_op' });
  assert.equal(customRel.effect, 'custom_effect');
  assert.deepEqual(customRel.extensions, [{ id: 'ext:meta', critical: false }]);

  // C2 #4: maxInlineBrakeHops: 1 folds 2-hop qD (WITH conflict_warning) and qE (WITHOUT conflict_warning!)
  const folded1 = compactReadResult(body, { maxInlineBrakeHops: 1, envelope: result.envelope });
  const foldedQd = folded1.folded_transitive_judgments.find(f => f.id === 'qD');
  const foldedQe = folded1.folded_transitive_judgments.find(f => f.id === 'qE');
  assert.ok(foldedQd && foldedQd.hop === 2);
  assert.ok(typeof foldedQd.conflict_warning === 'string' && foldedQd.conflict_warning.includes('qC') && !foldedQd.conflict_warning.includes('\n'));
  assert.ok(foldedQe && foldedQe.hop === 2);
  assert.equal(foldedQe.conflict_warning, undefined, 'non-conflict folded peer must not emit conflict_warning');

  // C2 #5: includeExamples default false omits examples; includeExamples: true inlines ONLY selected qA's example (not qC's peer-only example) and respects maxBytes!
  assert.equal(compact.examples, undefined);
  assert.equal(compact.truncated, true);
  assert.ok(compact.omitted_fields.includes('examples'));
  assert.ok(compact.omitted_fields.includes('support_peers'));
  assert.equal(typeof compact.full_read_hint, 'string');

  const withExamples = compactReadResult(body, { includeExamples: true, envelope: result.envelope });
  assert.equal(withExamples.examples?.length, 1);
  assert.equal(withExamples.examples[0].id, result.envelope.content.asset_index.find(d => d.target.kind === 'example' && d.target.id !== 'ex-peer-qc-only').target.id);
  assert.ok(!withExamples.examples.some(e => e.id === 'ex-peer-qc-only'), 'peer-only example must not be inlined');
  const withExBytes = Buffer.byteLength(JSON.stringify(withExamples), 'utf8');
  assert.throws(() => compactReadResult(body, { includeExamples: true, maxBytes: withExBytes - 1, envelope: result.envelope }), { code: 'READ_BUDGET_INSUFFICIENT' });
  assert.throws(() => compactReadResult(body, { includeExamples: 'yes' }), TypeError);

  // C1 + C3 on projectAssetOverview: precedence_notice first, truncated + omitted_fields + full_read_hint, and exact actual_bytes in degrade mode
  const ov = projectAssetOverview(result);
  assert.equal(Object.keys(ov)[0], 'precedence_notice');
  assert.equal(ov.precedence_notice, REALITY_FIRST_PREAMBLE);
  assert.equal(ov.truncated, true);
  assert.ok(ov.omitted_fields.includes('judgments'));
  assert.equal(ov.full_read_hint, 'Use --mode exact_selection --judgment-id <id> or --mode whole_asset to read full judgment statements.');

  // C1 complete/empty overview with nothing omitted -> truncated: false, omitted_fields: [], NO full_read_hint!
  const emptyOv = projectAssetOverview({
    view_contract: MODEL_VIEW_CONTRACT,
    view: 'body',
    status: 'catalog_only',
    fingerprint: { request_id: 'req:empty', snapshot_id: 'snap:empty', asset: { asset_id: 'a:empty', asset_version: '1.0.0', judgment_version: '1.0.0' } },
    content: { catalog: [] },
  });
  assert.equal(emptyOv.precedence_notice, REALITY_FIRST_PREAMBLE);
  assert.equal(emptyOv.truncated, false);
  assert.deepEqual(emptyOv.omitted_fields, []);
  assert.equal(Object.hasOwn(emptyOv, 'full_read_hint'), false);
  // Catalog with empty catalog -> truncated: false, no full_read_hint
  const emptyCat = compactReadResult({
    view_contract: MODEL_VIEW_CONTRACT,
    view: 'body',
    status: 'catalog_only',
    fingerprint: { request_id: 'req:empty', snapshot_id: 'snap:empty', asset: { asset_id: 'a:empty', asset_version: '1.0.0', judgment_version: '1.0.0' } },
    content: { catalog: [] },
  });
  assert.equal(emptyCat.precedence_notice, REALITY_FIRST_PREAMBLE);
  assert.equal(emptyCat.truncated, false);
  assert.deepEqual(emptyCat.omitted_fields, []);
  assert.equal(Object.hasOwn(emptyCat, 'full_read_hint'), false);

  // Overview degrade mode actual_bytes matches exact JSON UTF-8 byte length (zero 275 B precedence_notice mismatch!)
  let ovFloor;
  assert.throws(
    () => projectAssetOverview(result, { maxBytes: 100, budgetStrategy: 'degrade' }),
    err => { ovFloor = err.floorBytes; return err.code === 'READ_BUDGET_INSUFFICIENT'; },
  );
  const degOv = projectAssetOverview(result, { maxBytes: ovFloor, budgetStrategy: 'degrade' });
  assert.equal(degOv.precedence_notice, REALITY_FIRST_PREAMBLE);
  assert.equal(degOv.truncation_diagnostic.actual_bytes, Buffer.byteLength(JSON.stringify(degOv), 'utf8'));
  assert.equal(degOv.truncated, true);
  assert.ok(degOv.omitted_fields.length > 0);
});

test('Wave 1 Verifier P2 polish: extractCatalogWhenCue rejects punctuation-only input and balanceTruncatedQuotes closes nested delimiters in LIFO order', () => {
  const { extractCatalogWhenCue, balanceTruncatedQuotes } = require('../src/util.js');
  // 1. Punctuation / whitespace-only strings return undefined instead of leaking raw punctuation
  for (const punct of ['...', '— !? ()', '""', "''", '   ', '「」', '--- ;;; ,,,']) {
    assert.equal(extractCatalogWhenCue(punct), undefined, `punctuation-only input must return undefined: ${JSON.stringify(punct)}`);
  }
  // 2. Mixed nested unclosed delimiters close in exact LIFO stack order
  assert.equal(balanceTruncatedQuotes('Evaluating ("nested [unclosed'), 'Evaluating ("nested [unclosed]")');
  assert.equal(balanceTruncatedQuotes('Checking [outer (inner "quote'), 'Checking [outer (inner "quote")]');
  assert.equal(balanceTruncatedQuotes('回应“只有（内部「未闭合'), '回应“只有（内部「未闭合」）”');
  assert.equal(balanceTruncatedQuotes('阅读《书名（注释『引文'), '阅读《书名（注释『引文』）》');
  // Trailing open delimiters still strip cleanly before LIFO close
  assert.equal(balanceTruncatedQuotes('Evaluating ("nested ['), 'Evaluating ("nested")');
  // Possessive apostrophes still never trigger bogus closing single quotes
  assert.equal(balanceTruncatedQuotes("Checking (author's [draft"), "Checking (author's [draft])");
  // End-to-end via extractCatalogWhenCue on long nested-delimiter scope
  const nestedCue = extractCatalogWhenCue(
    'Evaluating ("nested [unclosed distributed consensus invariants across regional edge gateways under strict failover budgets today',
  );
  assert.ok(nestedCue && nestedCue.endsWith(']")…'), `expected LIFO closing ]")… in: ${nestedCue}`);
});

test('side-channel WeakMaps share state across distinct util.js module instances and preserve pre-installed globalThis WeakMaps', () => {
  const utilPath = require.resolve('../src/util.js');
  const originalCached = require.cache[utilPath];
  const ORIENT_SYM = Symbol.for('kdna.read.catalogOrientations/1');
  const ROUTING_SYM = Symbol.for('kdna.read.catalogRoutingHints/1');
  const OVERVIEW_SYM = Symbol.for('kdna.read.assetOverviewMetadata/1');
  const EXAMPLES_SYM = Symbol.for('kdna.read.selectedExamplesChannel/1');
  const allSymbols = [ORIENT_SYM, ROUTING_SYM, OVERVIEW_SYM, EXAMPLES_SYM];
  const savedGlobals = new Map(
    allSymbols.map(sym => [sym, { present: Object.hasOwn(globalThis, sym), value: globalThis[sym] }]),
  );

  try {
    // 1. Fresh lazy ??= initialization when globalThis slots are unset, then cross-instance sharing.
    for (const sym of allSymbols) delete globalThis[sym];

    delete require.cache[utilPath];
    const utilA = require(utilPath);
    delete require.cache[utilPath];
    const utilB = require(utilPath);
    assert.notStrictEqual(utilA, utilB, 'clearing require.cache must load two distinct util.js instances');

    // Positive: write via utilA on fresh target objects and read back identically via utilB.
    const orientTarget = {};
    const routingTarget = Object.freeze({});
    const overviewTarget = {};
    const examplesTarget = {};

    const orientation = { summary: 'Cross-bundle orientation', value_order: ['Safety', 'Clarity'] };
    const routingHints = { qA: { when: 'When shipping cross-bundle code', has_conflict: true } };
    const overviewMeta = { worldview: ['Reality > File'], conflicts: [{ id: 'rel-1', participants: ['qA', 'qC'] }] };
    const selectedExamples = [{ id: 'ex-shared', title: 'Shared example' }];

    utilA.setCatalogOrientation(orientTarget, orientation);
    utilA.setCatalogRoutingHints(routingTarget, routingHints);
    utilA.setAssetOverviewMetadata(overviewTarget, overviewMeta);
    utilA.setSelectedExamples(examplesTarget, selectedExamples);

    assert.strictEqual(utilB.getCatalogOrientation(orientTarget), orientation);
    assert.strictEqual(utilB.getCatalogRoutingHints(routingTarget), routingHints);
    assert.strictEqual(utilB.getAssetOverviewMetadata(overviewTarget), overviewMeta);
    assert.strictEqual(utilB.getSelectedExamples(examplesTarget), selectedExamples);

    // Direct globalThis[Symbol.for(...)] verification across all 4 shared WeakMaps.
    assert.ok(globalThis[ORIENT_SYM] instanceof WeakMap);
    assert.ok(globalThis[ROUTING_SYM] instanceof WeakMap);
    assert.ok(globalThis[OVERVIEW_SYM] instanceof WeakMap);
    assert.ok(globalThis[EXAMPLES_SYM] instanceof WeakMap);

    assert.strictEqual(globalThis[ORIENT_SYM].get(orientTarget), orientation);
    assert.strictEqual(
      globalThis[Symbol.for('kdna.read.catalogRoutingHints/1')].get(routingTarget),
      routingHints,
      'Symbol.for("kdna.read.catalogRoutingHints/1") must hold the shared WeakMap directly',
    );
    assert.strictEqual(globalThis[OVERVIEW_SYM].get(overviewTarget), overviewMeta);
    assert.strictEqual(globalThis[EXAMPLES_SYM].get(examplesTarget), selectedExamples);

    // Negative: unseen target object returns null from utilB for all 4 getters.
    const unseenTarget = {};
    assert.strictEqual(utilB.getCatalogOrientation(unseenTarget), null);
    assert.strictEqual(utilB.getCatalogRoutingHints(unseenTarget), null);
    assert.strictEqual(utilB.getAssetOverviewMetadata(unseenTarget), null);
    assert.strictEqual(utilB.getSelectedExamples(unseenTarget), null);

    // Negative: invalid / non-object targets are safely ignored without throwing.
    for (const badTarget of [null, undefined, false, 0, 42, 'target', Symbol('t'), () => {}]) {
      assert.doesNotThrow(() => utilA.setCatalogOrientation(badTarget, orientation));
      assert.doesNotThrow(() => utilA.setCatalogRoutingHints(badTarget, routingHints));
      assert.doesNotThrow(() => utilA.setAssetOverviewMetadata(badTarget, overviewMeta));
      assert.doesNotThrow(() => utilA.setSelectedExamples(badTarget, selectedExamples));
      assert.strictEqual(utilB.getCatalogOrientation(badTarget), null);
      assert.strictEqual(utilB.getCatalogRoutingHints(badTarget), null);
      assert.strictEqual(utilB.getAssetOverviewMetadata(badTarget), null);
      assert.strictEqual(utilB.getSelectedExamples(badTarget), null);
    }

    // Negative: invalid / non-object payloads (and non-array selectedExamples) are ignored without throwing.
    for (const badPayload of [null, undefined, false, 0, 123, 'payload', Symbol('p'), () => {}]) {
      const target = {};
      assert.doesNotThrow(() => utilA.setCatalogOrientation(target, badPayload));
      assert.doesNotThrow(() => utilA.setCatalogRoutingHints(target, badPayload));
      assert.doesNotThrow(() => utilA.setAssetOverviewMetadata(target, badPayload));
      assert.doesNotThrow(() => utilA.setSelectedExamples(target, badPayload));
      assert.strictEqual(utilB.getCatalogOrientation(target), null);
      assert.strictEqual(utilB.getCatalogRoutingHints(target), null);
      assert.strictEqual(utilB.getAssetOverviewMetadata(target), null);
      assert.strictEqual(utilB.getSelectedExamples(target), null);
    }
    const nonArrayExamplesTarget = {};
    assert.doesNotThrow(() => utilA.setSelectedExamples(nonArrayExamplesTarget, { id: 'not-an-array' }));
    assert.strictEqual(utilB.getSelectedExamples(nonArrayExamplesTarget), null);

    // 2. Preserve existing WeakMaps already installed on globalThis by a consumer (e.g. KDNA Reader 0.4.1).
    const preOrient = new WeakMap();
    const preRouting = new WeakMap();
    const preOverview = new WeakMap();
    const preExamples = new WeakMap();
    const consumerTarget = {};
    const consumerOrient = { summary: 'Pre-installed consumer orientation' };
    const consumerRouting = { qConsumer: { when: 'Pre-installed routing cue' } };
    const consumerOverview = { worldview: ['Consumer pre-installed'] };
    const consumerExamples = [{ id: 'ex-consumer' }];

    preOrient.set(consumerTarget, consumerOrient);
    preRouting.set(consumerTarget, consumerRouting);
    preOverview.set(consumerTarget, consumerOverview);
    preExamples.set(consumerTarget, consumerExamples);

    globalThis[ORIENT_SYM] = preOrient;
    globalThis[ROUTING_SYM] = preRouting;
    globalThis[OVERVIEW_SYM] = preOverview;
    globalThis[EXAMPLES_SYM] = preExamples;

    delete require.cache[utilPath];
    const utilC = require(utilPath);
    assert.notStrictEqual(utilC, utilA);

    assert.strictEqual(globalThis[ORIENT_SYM], preOrient);
    assert.strictEqual(globalThis[ROUTING_SYM], preRouting);
    assert.strictEqual(globalThis[OVERVIEW_SYM], preOverview);
    assert.strictEqual(globalThis[EXAMPLES_SYM], preExamples);

    assert.strictEqual(utilC.getCatalogOrientation(consumerTarget), consumerOrient);
    assert.strictEqual(utilC.getCatalogRoutingHints(consumerTarget), consumerRouting);
    assert.strictEqual(utilC.getAssetOverviewMetadata(consumerTarget), consumerOverview);
    assert.strictEqual(utilC.getSelectedExamples(consumerTarget), consumerExamples);

    const writtenByUtilC = {};
    utilC.setCatalogRoutingHints(writtenByUtilC, routingHints);
    assert.strictEqual(preRouting.get(writtenByUtilC), routingHints);
  } finally {
    for (const [sym, entry] of savedGlobals) {
      if (entry.present) globalThis[sym] = entry.value;
      else delete globalThis[sym];
    }
    if (originalCached) require.cache[utilPath] = originalCached;
    else delete require.cache[utilPath];
  }
});

test('Bug 3A: request_id and snapshot_id are pinned to tail of compact JSON outputs for >=90% deterministic byte-prefix stability', async () => {
  const REQ_A = 'req:11111111-1111-4111-8111-111111111111';
  const SNAP_A = 'section-scoped:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const REQ_B = 'req:22222222-2222-4222-8222-222222222222';
  const SNAP_B = 'section-scoped:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  function withVolatileIds(view, requestId, snapshotId) {
    const copy = thaw(view);
    if (copy.fingerprint) {
      copy.fingerprint.request_id = requestId;
      copy.fingerprint.snapshot_id = snapshotId;
    } else if (copy.envelope) {
      copy.envelope.request_id = requestId;
      copy.envelope.snapshot_id = snapshotId;
    }
    return copy;
  }

  function assertPrefixStableTail(label, outA, outB, { expectDegraded = false, minPrefixRatio = 0.9 } = {}) {
    const keysA = Object.keys(outA);
    const keysB = Object.keys(outB);
    assert.deepEqual(keysA, keysB, `${label}: key order must match across runs`);
    assert.deepEqual(keysA.slice(-2), ['request_id', 'snapshot_id'], `${label}: request_id & snapshot_id must be trailing keys`);
    assert.equal(keysA[0], 'precedence_notice', `${label}: precedence_notice remains leading key`);
    assert.equal(outA.request_id, REQ_A);
    assert.equal(outA.snapshot_id, SNAP_A);
    assert.equal(outB.request_id, REQ_B);
    assert.equal(outB.snapshot_id, SNAP_B);

    const jsonA = JSON.stringify(outA);
    const jsonB = JSON.stringify(outB);
    const bufA = Buffer.from(jsonA, 'utf8');
    const bufB = Buffer.from(jsonB, 'utf8');

    if (expectDegraded) {
      assert.deepEqual(
        keysA.slice(-3),
        ['truncation_diagnostic', 'request_id', 'snapshot_id'],
        `${label}: truncation_diagnostic must precede request_id & snapshot_id`,
      );
      assert.equal(outA.truncation_diagnostic?.actual_bytes, bufA.length, `${label}: 0 B drift on run A`);
      assert.equal(outB.truncation_diagnostic?.actual_bytes, bufB.length, `${label}: 0 B drift on run B`);
    }

    const idxA = jsonA.indexOf('"request_id":');
    const idxB = jsonB.indexOf('"request_id":');
    assert.ok(idxA > 0 && idxA === idxB, `${label}: "request_id" must start at identical offset (${idxA} vs ${idxB})`);
    const prefixBytes = Buffer.byteLength(jsonA.slice(0, idxA), 'utf8');
    assert.equal(
      Buffer.compare(bufA.subarray(0, prefixBytes), bufB.subarray(0, prefixBytes)),
      0,
      `${label}: serialized UTF-8 bytes must be 100% identical up to "request_id"`,
    );
    const ratio = prefixBytes / Math.max(bufA.length, bufB.length);
    assert.ok(
      ratio >= minPrefixRatio,
      `${label}: deterministic prefix ratio ${(ratio * 100).toFixed(2)}% (${prefixBytes}/${Math.max(bufA.length, bufB.length)} B) must be >= ${(minPrefixRatio * 100).toFixed(0)}%`,
    );
  }

  // Build a realistic 12-judgment complex asset with worldview, value_order, conflict/support peers, reasons, and examples.
  const { asset, admitted, host, result: selResult } = await readMembers({
    edit: a => {
      addMemberGraph(a);
      a.manifest.summary = 'Realistic multi-judgment fixture for Bug 3A prompt-cache prefix stability verification.';
      a.manifest.creator = { id: a.payload.actors[0].id, name: 'Prefix Stability Author', kind: 'person' };
      a.payload.declarations.highest_question = {
        state: 'provided',
        value: 'How do we keep compact JSON outputs byte-identical up to volatile request and snapshot identifiers?',
      };
      a.payload.shared_declarations.push(
        {
          id: 'sd-worldview-3a',
          kind: 'worldview',
          name: 'Prefix Stability Framing',
          subject: { actor_ids: [a.payload.actors[0].id], statement: 'Stable prefixes maximize KV prompt caching.' },
          applies_to: { kind: 'asset' },
          value: ['Place deterministic content first and per-call request/snapshot UUIDs at the tail.'],
        },
        {
          id: 'sd-value-order-3a',
          kind: 'value_order',
          name: 'Safety First',
          subject: { actor_ids: [a.payload.actors[0].id], statement: 'Safety before brevity.' },
          applies_to: { kind: 'asset' },
          value: ['Preserve conflict brakes and boundaries', 'Keep deterministic prefix stable'],
        },
      );
      const template = structuredClone(a.payload.judgments.find(j => j.id === 'qC'));
      template.parent_ref = null;
      for (let i = a.payload.judgments.length; i < 12; i++) {
        const id = 'q' + String(i + 1).padStart(2, '0');
        const j = structuredClone(template);
        j.id = id;
        j.focus = `Judgment ${i + 1}: preserve deterministic ordering across repeated reads`;
        j.scope = { statement: `Applies to scenario ${i + 1} whenever compact JSON is serialized for model consumption.` };
        j.result_contract = { ...structuredClone(template.result_contract), id: `out-${id}` };
        j.result = { ...structuredClone(template.result), contract_ref: `out-${id}` };
        j.method = { ...structuredClone(template.method), components: template.method.components.map((c, idx) => ({ ...c, id: `${id}-c${idx}` })) };
        j.ports = [];
        j.inputs = [];
        j.content_uses = [];
        j.reason_refs = [];
        a.payload.judgments.push(j);
        a.payload.reading_order.push(id);
      }
      a.payload.reasons.push({
        id: 'reason-qa-extra',
        role: 'support',
        judgment_ref: 'qA',
        statement: 'Detailed rationale providing substantial deterministic prose so tier degradation trims non-safety prose cleanly while keeping safety brakes intact.',
        component_refs: [],
      });
      a.payload.judgments.find(j => j.id === 'qA').reason_refs = ['reason-qa-extra'];
      a.payload.examples[0].adopted_judgments = [{ kind: 'local', judgment_id: 'qA' }];
    },
  });

  // 1. catalog mode
  const catalogOnly = asRetained(selResult, { mode: 'catalog', status: 'catalog_only' });
  catalogOnly.envelope.content = {
    catalog: thaw(selResult.envelope.content.catalog),
    asset_index: thaw(selResult.envelope.content.asset_index),
  };
  const catViewA = projectModelView(withVolatileIds(catalogOnly, REQ_A, SNAP_A), { mode: 'catalog' });
  const catViewB = projectModelView(withVolatileIds(catalogOnly, REQ_B, SNAP_B), { mode: 'catalog' });
  assertPrefixStableTail('compact:catalog', compactReadResult(catViewA), compactReadResult(catViewB));

  // 2. exact_selection mode
  const selView = projectModelView(selResult, { mode: 'exact_selection' });
  const selOutA = compactReadResult(withVolatileIds(selView, REQ_A, SNAP_A));
  const selOutB = compactReadResult(withVolatileIds(selView, REQ_B, SNAP_B));
  assertPrefixStableTail('compact:exact_selection', selOutA, selOutB);

  // 3. exact_selection degrade budget mode (forces Tier degradation + truncation_diagnostic + 0 B drift)
  const selFullBytes = Buffer.byteLength(JSON.stringify(selOutA), 'utf8');
  const selBudget = selFullBytes - 200;
  const selDegA = compactReadResult(withVolatileIds(selView, REQ_A, SNAP_A), { maxBytes: selBudget, budgetStrategy: 'degrade' });
  const selDegB = compactReadResult(withVolatileIds(selView, REQ_B, SNAP_B), { maxBytes: selBudget, budgetStrategy: 'degrade' });
  assertPrefixStableTail('compact:exact_selection:degrade', selDegA, selDegB, { expectDegraded: true });

  // 3b. degrade edge case where input starts untruncated (no full_read_hint) and degrade injects BOTH full_read_hint and truncation_diagnostic
  const untruncatedView = {
    view_contract: MODEL_VIEW_CONTRACT,
    view: 'body',
    status: 'ready',
    fingerprint: {
      request_id: REQ_A,
      snapshot_id: SNAP_A,
      asset: { asset_id: 'asset:untrunc-degrade', asset_version: '1.0.0', judgment_version: '1.0.0' },
    },
    content: {
      selected: { judgment_ids: ['j:0'] },
      declarations: [],
      closure: [
        {
          id: 'node:j:0',
          role: 'judgment',
          owner_judgment_id: 'j:0',
          target: { kind: 'judgment', id: 'j:0' },
          value: {
            id: 'j:0',
            focus: 'Untruncated judgment before degrade',
            form: 'conclusion',
            answer_kind: { term: 'determination' },
            core_expression: { statement: 'Core statement that stays intact under degradation with deterministic operational framing. '.repeat(8), qualification_refs: [] },
            result: { statement: 'Core statement that stays intact under degradation with deterministic operational framing. '.repeat(8) },
            result_contract: { id: 'rc:0', kind: 'text' },
            method: { method: { term: 'experience' }, components: [] },
            material_refs: [],
            reason_refs: ['r:0'],
            parent_ref: null,
            ports: [],
            inputs: [],
            content_uses: [],
          },
        },
        {
          id: 'node:r:0',
          role: 'reason',
          owner_judgment_id: 'j:0',
          target: { kind: 'reason', id: 'r:0' },
          value: { id: 'r:0', role: 'support', judgment_ref: 'j:0', statement: 'Long degradable rationale prose. '.repeat(45), component_refs: [] },
        },
      ],
      relationships: [],
    },
  };
  const untruncBase = compactReadResult(untruncatedView);
  assert.equal(untruncBase.truncated, false);
  assert.equal(Object.hasOwn(untruncBase, 'full_read_hint'), false);
  const untruncBudget = Buffer.byteLength(JSON.stringify(untruncBase), 'utf8') - 500;
  const untruncDegA = compactReadResult(withVolatileIds(untruncatedView, REQ_A, SNAP_A), { maxBytes: untruncBudget, budgetStrategy: 'degrade' });
  const untruncDegB = compactReadResult(withVolatileIds(untruncatedView, REQ_B, SNAP_B), { maxBytes: untruncBudget, budgetStrategy: 'degrade' });
  assert.equal(untruncDegA.truncated, true);
  assert.equal(typeof untruncDegA.full_read_hint, 'string');
  assertPrefixStableTail('compact:untruncated->degrade', untruncDegA, untruncDegB, { expectDegraded: true });

  // 4. expand mode (both full expand envelope and focused target expand)
  const exHandle = selResult.envelope.content.expansion_handles.find(h => h.target.kind === 'example');
  assert.ok(exHandle);
  const expRes = await readBrowser(
    admitted.snapshot,
    { ...F.candidate(tuple, asset, 'whole_asset', 'x', 8000000), mode: 'expand', selection: selResult.envelope.content.selected, handle: exHandle },
    control,
    host.provider,
  );
  assert.equal(expRes.envelope.status, 'ready');
  const expView = projectModelView(expRes, { mode: 'expand' });
  assertPrefixStableTail(
    'compact:expand:full',
    compactReadResult(withVolatileIds(expView, REQ_A, SNAP_A)),
    compactReadResult(withVolatileIds(expView, REQ_B, SNAP_B)),
  );
  assertPrefixStableTail(
    'compact:expand:target',
    compactReadResult(withVolatileIds(expView, REQ_A, SNAP_A), { target: exHandle.target }),
    compactReadResult(withVolatileIds(expView, REQ_B, SNAP_B), { target: exHandle.target }),
  );

  // 5. projectAssetOverview (normal and degrade budget mode)
  const wholeRes = await readBrowser(admitted.snapshot, request(asset, 'whole_asset'), control, host.provider);
  assert.equal(wholeRes.envelope.status, 'ready');
  const ovA = projectAssetOverview(withVolatileIds(wholeRes, REQ_A, SNAP_A), { includeHandles: false });
  const ovB = projectAssetOverview(withVolatileIds(wholeRes, REQ_B, SNAP_B), { includeHandles: false });
  assertPrefixStableTail('overview:normal', ovA, ovB);

  const ovBytes = Buffer.byteLength(JSON.stringify(ovA), 'utf8');
  const ovBudget = ovBytes - 200;
  const ovDegA = projectAssetOverview(withVolatileIds(wholeRes, REQ_A, SNAP_A), { includeHandles: false, maxBytes: ovBudget, budgetStrategy: 'degrade' });
  const ovDegB = projectAssetOverview(withVolatileIds(wholeRes, REQ_B, SNAP_B), { includeHandles: false, maxBytes: ovBudget, budgetStrategy: 'degrade' });
  assertPrefixStableTail('overview:degrade', ovDegA, ovDegB, { expectDegraded: true });
});

test('F-10 composeMultiAssetCatalog hoists volatile keys to trailing tail (>=99% shared prefix vs <50% naive concat) and survives 16-way concurrency', async () => {
  const {
    composeMultiAssetCatalog,
    MULTI_CATALOG_CONTRACT,
    MULTI_ASSET_SAFETY_GATE,
    stripVolatileKeysFromAssetEntry,
  } = req('@aikdna/kdna-read/compact-view');
  const esmMod = await import('../src/compact-view.mjs');
  assert.equal(esmMod.MULTI_CATALOG_CONTRACT, MULTI_CATALOG_CONTRACT);
  assert.equal(typeof esmMod.composeMultiAssetCatalog, 'function');
  assert.equal(typeof esmMod.stripVolatileKeysFromAssetEntry, 'function');

  const sharedPrefixBytes = (a, b) => {
    const ba = Buffer.from(a, 'utf8');
    const bb = Buffer.from(b, 'utf8');
    const limit = Math.min(ba.length, bb.length);
    let i = 0;
    while (i < limit && ba[i] === bb[i]) i++;
    return i;
  };

  // Build 3 realistic multi-judgment compact catalogs (~25-35 KB combined) mirroring 3 distinct .kdna assets
  const makeSyntheticCompactCatalog = (assetSlug, title, jCount, reqId, snapId) => {
    const catalog = [];
    for (let i = 0; i < jCount; i++) {
      catalog.push({
        judgment_id: `${assetSlug}:j-${String(i + 1).padStart(2, '0')}`,
        focus: `${title} decision boundary #${i + 1}: when competing goals collide, which floor holds?`,
        when: `Evaluating ${assetSlug} workflow stage ${i + 1} with competing trade-offs and stop rules…`,
        has_conflict: i % 3 === 0 ? true : undefined,
        has_boundary: true,
        has_exception: i % 4 === 0 ? true : undefined,
      });
    }
    return {
      precedence_notice: REALITY_FIRST_PREAMBLE,
      compact: COMPACT_READ_CONTRACT,
      view_contract: 'kdna.read.model-view/0.2.0',
      view: 'body',
      status: 'catalog_only',
      asset: {
        asset_id: `asset:${assetSlug}`,
        asset_version: '1.0.0',
        judgment_version: '1.0.0',
        title,
        summary: `Deterministic judgment catalog for ${title} with explicit safety brakes and stop-rules.`,
        scope: `Applies to ${title} decisions; carries explicit internal safety circuit-breakers.`,
      },
      highest_question: `What governing principles and stop-rules define ${title}?`,
      catalog,
      catalog_routing_summary: {
        cue_source: 'scope',
        when_cjk_char_weight: 0.5,
        all_have_boundary: true,
        counts: {
          judgments: jCount,
          conflict: catalog.filter(c => c.has_conflict).length,
          qualify: 0,
          boundary: jCount,
          exception: catalog.filter(c => c.has_exception).length,
        },
        routing_guidance: {
          abstain_safety_gate: 'Before returning selected_ids: [], scan catalog[] for safety, boundary, refusal, stop, or circuit-breaker entries; route any triggered safety entry instead of returning [].',
          zero_selection_states: ['out_of_domain', 'asset_metadata_only'],
        },
        asset_boundaries: [`${title} never waives human authorization or safety stops.`],
      },
      truncated: true,
      omitted_fields: ['examples', 'judgments'],
      request_id: reqId,
      snapshot_id: snapId,
    };
  };

  const runTurn = (turnIdx, order = 'preserve') => {
    const c1 = makeSyntheticCompactCatalog('whitepaper-demo', 'AIKDNA Whitepaper', 44, `cli:wp-${turnIdx}-1111`, `section-snapshot:wp-${turnIdx}-aaaa`);
    const c2 = makeSyntheticCompactCatalog('dialogue-demo', 'Dialogue System', 34, `cli:dl-${turnIdx}-2222`, `section-snapshot:dl-${turnIdx}-bbbb`);
    const c3 = makeSyntheticCompactCatalog('code-review-demo', 'Code Review System', 22, `cli:cr-${turnIdx}-3333`, `section-snapshot:cr-${turnIdx}-cccc`);
    const naiveConcat = [c1, c2, c3].map(c => JSON.stringify(c)).join('\n');
    const unified = composeMultiAssetCatalog(
      [
        { file: 'whitepaper.kdna', artifact_digest: 'sha256:' + 'a'.repeat(64), compact: c1 },
        { file: 'dialogue.kdna', artifact_digest: 'sha256:' + 'b'.repeat(64), compact: c2 },
        { file: 'code-review.kdna', artifact_digest: 'sha256:' + 'c'.repeat(64), compact: c3 },
      ],
      { requestId: `cli:batch-${turnIdx}-9999-xxxx`, order },
    );
    return { unified, naiveConcat };
  };

  const t1 = runTurn(1);
  const t2 = runTurn(2);
  const s1 = JSON.stringify(t1.unified);
  const s2 = JSON.stringify(t2.unified);

  // 1. Structural & F-01 routing invariants
  assert.equal(t1.unified.multi_asset, MULTI_CATALOG_CONTRACT);
  assert.equal(t1.unified.asset_count, 3);
  assert.equal(t1.unified.assets.length, 3);
  assert.equal(t1.unified.routing_summary.counts.judgments, 100);
  assert.equal(t1.unified.routing_summary.routing_guidance.multi_asset_safety_gate, MULTI_ASSET_SAFETY_GATE);
  assert.equal(t1.unified.routing_summary.asset_boundaries.length, 3);
  assert.deepEqual(Object.keys(t1.unified).slice(-2), ['request_id', 'snapshot_ids']);
  assert.equal(t1.unified.snapshot_ids.length, 3);

  // ZERO volatile keys inside assets[]
  for (const a of t1.unified.assets) {
    assert.equal(Object.hasOwn(a, 'request_id'), false);
    assert.equal(Object.hasOwn(a, 'snapshot_id'), false);
    assert.equal(Object.hasOwn(a, 'precedence_notice'), false);
  }

  // 2. Prefix-cache invariant: unified >= 99.0% vs naive concat < 50%
  const unifiedPrefix = sharedPrefixBytes(s1, s2);
  const unifiedRatio = unifiedPrefix / Buffer.byteLength(s1, 'utf8');
  assert.ok(
    unifiedRatio >= 0.99,
    `Expected unified multi-asset catalog shared prefix >= 99.0%, got ${(unifiedRatio * 100).toFixed(2)}% (${unifiedPrefix}/${Buffer.byteLength(s1, 'utf8')})`,
  );
  const naivePrefix = sharedPrefixBytes(t1.naiveConcat, t2.naiveConcat);
  const naiveRatio = naivePrefix / Buffer.byteLength(t1.naiveConcat, 'utf8');
  assert.ok(
    naiveRatio < 0.50,
    `Expected naive concatenation negative control < 50%, got ${(naiveRatio * 100).toFixed(2)}%`,
  );

  // 3. Order mode: deterministic sorts by asset_id regardless of input order
  const det = runTurn(1, 'deterministic').unified;
  assert.deepEqual(
    det.assets.map(a => a.asset.asset_id),
    ['asset:code-review-demo', 'asset:dialogue-demo', 'asset:whitepaper-demo'],
  );
  assert.deepEqual(det.snapshot_ids, [
    'section-snapshot:cr-1-cccc',
    'section-snapshot:dl-1-bbbb',
    'section-snapshot:wp-1-aaaa',
  ]);

  // 4. Budget degrade keeps trailing volatile keys and safety routing summary intact
  const degInputs = [
    { file: 'whitepaper.kdna', artifact_digest: 'sha256:' + 'a'.repeat(64), compact: makeSyntheticCompactCatalog('whitepaper-demo', 'AIKDNA Whitepaper', 44, 'cli:r1', 'section-snapshot:s1') },
    { file: 'dialogue.kdna', artifact_digest: 'sha256:' + 'b'.repeat(64), compact: makeSyntheticCompactCatalog('dialogue-demo', 'Dialogue System', 34, 'cli:r2', 'section-snapshot:s2') },
    { file: 'code-review.kdna', artifact_digest: 'sha256:' + 'c'.repeat(64), compact: makeSyntheticCompactCatalog('code-review-demo', 'Code Review System', 22, 'cli:r3', 'section-snapshot:s3') },
  ];
  const degBaseBytes = Buffer.byteLength(JSON.stringify(composeMultiAssetCatalog(degInputs, { requestId: 'cli:deg-1' })), 'utf8');
  const deg1 = composeMultiAssetCatalog(degInputs, { requestId: 'cli:deg-1', maxBytes: degBaseBytes - 150, budgetStrategy: 'degrade' });
  assert.ok(Buffer.byteLength(JSON.stringify(deg1), 'utf8') <= degBaseBytes - 150);
  assert.deepEqual(Object.keys(deg1).slice(-3), ['truncation_diagnostic', 'request_id', 'snapshot_ids']);
  assert.equal(deg1.routing_summary.routing_guidance.multi_asset_safety_gate, MULTI_ASSET_SAFETY_GATE);

  // 5. 16-way concurrent stress check: 0 errors, 0 cross-bleed, >= 99% prefix across all 16
  const results = await Promise.all(
    Array.from({ length: 16 }, (_, idx) => Promise.resolve().then(() => runTurn(100 + idx))),
  );
  const baseStr = JSON.stringify(results[0].unified);
  const reqIds = new Set();
  for (let i = 0; i < results.length; i++) {
    const u = results[i].unified;
    reqIds.add(u.request_id);
    assert.equal(u.asset_count, 3);
    assert.deepEqual(u.assets.map(a => a.asset.asset_id), ['asset:whitepaper-demo', 'asset:dialogue-demo', 'asset:code-review-demo']);
    const str = JSON.stringify(u);
    const ratio = sharedPrefixBytes(baseStr, str) / Buffer.byteLength(baseStr, 'utf8');
    assert.ok(ratio >= 0.99, `Concurrent slot ${i} shared prefix dropped to ${(ratio * 100).toFixed(2)}%`);
  }
  assert.equal(reqIds.size, 16);

  // 6. P0-5 compact: false preserves body view shape without forcing compaction or emitting compact header,
  //    and recursively strips deep volatile keys (fingerprint.request_id, control.correlation.request_id, handle_id).
  const bodyInput1 = {
    view_contract: 'kdna.read.model-view/0.2.0',
    view: 'body',
    status: 'catalog_only',
    fingerprint: {
      request_id: 'cli:inner-body-1',
      snapshot_id: 'section-snapshot:inner-body-1',
      asset: { asset_id: 'asset:body-alpha', asset_version: '1.0.0', judgment_version: '1.0.0' },
      attested: { A: 'sha256:' + 'd'.repeat(64) },
    },
    content: {
      catalog: [{ judgment_id: 'j:alpha', focus: 'What holds for alpha?' }],
      deferred_summary: { items: [{ kind: 'example', id: 'ex:1', handle_id: 'retained-handle:random-1' }] },
    },
  };
  const bodyInput2 = {
    status: 'rejected',
    control: {
      code: 'READ_RESPONSE_BUDGET_TOO_SMALL',
      correlation: { state: 'validated', request_id: 'cli:inner-err-2' },
    },
  };
  const nonCompact = composeMultiAssetCatalog(
    [
      { file: 'alpha.kdna', view: bodyInput1 },
      { file: 'failed.kdna', ...bodyInput2 },
    ],
    { requestId: 'cli:outer-nc-1', compact: false },
  );
  assert.equal(Object.hasOwn(nonCompact, 'compact'), false, 'compact: false must omit top-level compact contract');
  assert.equal(nonCompact.status, 'partial');
  assert.equal(nonCompact.assets[0].view_contract, 'kdna.read.model-view/0.2.0');
  assert.equal(Object.hasOwn(nonCompact.assets[0], 'compact'), false, 'compact: false must not force-compact body views');
  assert.equal(Object.hasOwn(nonCompact.assets[0].fingerprint, 'request_id'), false);
  assert.equal(Object.hasOwn(nonCompact.assets[0].fingerprint, 'snapshot_id'), false);
  assert.equal(Object.hasOwn(nonCompact.assets[0].content.deferred_summary.items[0], 'handle_id'), false);
  assert.equal(Object.hasOwn(nonCompact.assets[1].control.correlation, 'request_id'), false);
  assert.deepEqual(Object.keys(nonCompact).slice(-2), ['request_id', 'snapshot_ids']);
  assert.deepEqual(nonCompact.snapshot_ids, ['section-snapshot:inner-body-1', null]);

  // 7. P0-A direct composeMultiAssetCatalog file sanitization: duplicate identical paths keep plain basename,
  //    cross-username & ~/ & /var/folders collisions NEVER leak usernames or OS temp roots!
  const directSanitized = composeMultiAssetCatalog(
    [
      { file: '/Users/alice/foo.kdna', view: bodyInput1 },
      { file: '/Users/bob/foo.kdna', view: bodyInput1 },
      { file: '/Users/alice/proj/dup.kdna', view: bodyInput1 },
      { file: '/Users/alice/proj/dup.kdna', view: bodyInput1 },
      { file: '~/shallow.kdna', view: bodyInput1 },
      { file: '/private/var/folders/xx/yy/T/shallow.kdna', view: bodyInput1 },
    ],
    { requestId: 'cli:outer-p0a', compact: false },
  );
  const directFiles = directSanitized.assets.map(a => a.file);
  assert.deepEqual(directFiles, [
    'foo.kdna#1',
    'foo.kdna#2',
    'dup.kdna',
    'dup.kdna',
    'shallow.kdna#1',
    'shallow.kdna#2',
  ]);
  const directStr = JSON.stringify(directSanitized);
  for (const forbidden of ['alice', 'bob', '/Users/', '/var/folders', '~/']) {
    assert.equal(directStr.includes(forbidden), false, `direct composeMultiAssetCatalog leaked ${forbidden}`);
  }
});

test('cacheStable: true delivers 100.0000% byte-identical SHA-256 across catalog, overview, exact_selection, expand, multi-catalog, multi-selection, and pure-JS sandbox SHA-256', async () => {
  const crypto = require('node:crypto');
  const fs = require('node:fs');
  const vm = require('node:vm');
  const { createRequire } = require('node:module');
  const {
    composeMultiAssetCatalog,
    composeMultiAssetSelection,
    MULTI_SELECTION_CONTRACT,
    WIRE_DEDUP_CONTRACT,
    compactTrustBadge,
    sha256JcsDigest,
  } = req('@aikdna/kdna-read/compact-view');
  const esmMod = await import('../src/compact-view.mjs');
  assert.equal(esmMod.MULTI_SELECTION_CONTRACT, MULTI_SELECTION_CONTRACT);
  assert.equal(esmMod.WIRE_DEDUP_CONTRACT, WIRE_DEDUP_CONTRACT);
  assert.equal(esmMod.composeMultiAssetSelection, composeMultiAssetSelection);
  assert.equal(esmMod.compactTrustBadge, compactTrustBadge);
  assert.equal(esmMod.sha256JcsDigest, sha256JcsDigest);

  // 1. Browser sandbox purity: pure-JS FIPS 180-4 SHA-256 in util.js with process === undefined matches node:crypto
  const utilPath = path.resolve(__dirname, '../src/util.js');
  const sandboxCtx = {
    module: { exports: {} },
    require: createRequire(utilPath),
    TextEncoder,
    TextDecoder,
  };
  vm.runInNewContext(fs.readFileSync(utilPath, 'utf8'), sandboxCtx, { filename: utilPath });
  const pureUtil = sandboxCtx.module.exports;
  assert.equal(typeof pureUtil.sha256JcsDigest, 'function');
  for (const sample of [
    {},
    { b: 1, a: [2, '中文🚀', true, null] },
    { nested: { z: 'x'.repeat(200), a: 'hello' } },
  ]) {
    const pureDigest = pureUtil.sha256JcsDigest(sample);
    const nodeDigest = sha256JcsDigest(sample);
    const expected = 'sha256:' + crypto.createHash('sha256').update(pureUtil.jcs(sample), 'utf8').digest('hex');
    assert.equal(pureDigest, expected);
    assert.equal(nodeDigest, expected);
  }
  assert.equal(/require\(['"]node:/.test(fs.readFileSync(utilPath, 'utf8')), false, 'util.js must have zero static node:* imports');
  assert.equal(/require\(['"]node:/.test(fs.readFileSync(path.resolve(__dirname, '../src/compact-view.js'), 'utf8')), false, 'compact-view.js must have zero static node:* imports');

  // 2. Repeated calls with different request_id / snapshot_id / handle_id produce 100.0000% identical bytes
  const editRich = asset => {
    addMemberGraph(asset);
    if (asset.payload.examples?.[0]) {
      asset.payload.examples[0].adopted_judgments = [{ kind: 'local', judgment_id: 'qA' }];
    }
    asset.payload.shared_declarations.push(
      { id: 'sd-wv', kind: 'worldview', name: 'Worldview', subject: { actor_ids: [asset.payload.actors[0].id], statement: 'Worldview.' }, applies_to: { kind: 'asset' }, value: ['Worldview prose.'] },
      { id: 'sd-vo', kind: 'value_order', name: 'Values', subject: { actor_ids: [asset.payload.actors[0].id], statement: 'Values.' }, applies_to: { kind: 'asset' }, value: ['Safety first'] },
    );
  };
  const runOnce = async (reqSuffix) => {
    const { asset, admitted } = prepared('complex', editRich);
    const host = countingHost();
    const catRes = await readBrowser(admitted.snapshot, { ...request(asset, 'catalog'), request_id: 'req:cat:' + reqSuffix }, control, host.provider);
    const wholeRes = await readBrowser(admitted.snapshot, { ...request(asset, 'whole_asset'), request_id: 'req:whole:' + reqSuffix }, control, host.provider);
    const selRes = await readBrowser(admitted.snapshot, { ...request(asset, 'exact_selection', 'qA'), request_id: 'req:sel:' + reqSuffix }, control, host.provider);
    const exHandle = selRes.envelope.content.expansion_handles.find(h => h.target.kind === 'example');
    const expRes = await readBrowser(admitted.snapshot, { ...F.candidate(tuple, asset, 'whole_asset', 'x', 8000000), request_id: 'req:exp:' + reqSuffix, mode: 'expand', selection: selRes.envelope.content.selected, handle: exHandle }, control, host.provider);

    const catMv = projectModelView(catRes, { mode: 'catalog' });
    const selMv = projectModelView(selRes, { mode: 'exact_selection' });
    const expMv = projectModelView(expRes, { mode: 'expand' });

    const catOut = compactReadResult(catMv, { envelope: catRes, cacheStable: true });
    const ovOut = projectAssetOverview(wholeRes, { cacheStable: true });
    const selOut = compactReadResult(selMv, { envelope: selRes, cacheStable: true });
    const expOut = compactReadResult(expMv, { target: exHandle.target, envelope: expRes, cacheStable: true });
    const multiCatOut = composeMultiAssetCatalog([{ file: 'a.kdna', view: catMv, envelope: catRes }], { cacheStable: true });
    const multiSelOut = composeMultiAssetSelection([{ file: 'a.kdna', view: selMv, envelope: selRes }], { cacheStable: true, wireDedup: true, catalogDigest: multiCatOut.catalog_digest });
    return { catOut, ovOut, selOut, expOut, multiCatOut, multiSelOut };
  };

  const r1 = await runOnce('run-1-aaaa');
  const r2 = await runOnce('run-2-bbbb');
  const sha = v => crypto.createHash('sha256').update(JSON.stringify(v), 'utf8').digest('hex');

  for (const key of ['catOut', 'ovOut', 'selOut', 'expOut', 'multiCatOut', 'multiSelOut']) {
    const s1 = JSON.stringify(r1[key]);
    const s2 = JSON.stringify(r2[key]);
    assert.equal(sha(r1[key]), sha(r2[key]), `${key} must be 100% byte-identical across repeated calls`);
    assert.equal(s1, s2, `${key} JSON strings must match verbatim`);
    assert.equal(/retained-handle:|protected-handle:|section-handle:/.test(s1), false, `${key} must contain zero random handles`);
    assert.equal(Object.hasOwn(r1[key], 'request_id'), false, `${key} must omit request_id`);
    assert.equal(Object.hasOwn(r1[key], 'snapshot_id'), false, `${key} must omit snapshot_id`);
    assert.equal(Object.hasOwn(r1[key], 'snapshot_ids'), false, `${key} must omit snapshot_ids`);
  }
  assert.match(r1.catOut.catalog_digest, /^sha256:[0-9a-f]{64}$/);
  assert.match(r1.multiCatOut.catalog_digest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(r1.catOut.catalog_digest, r2.catOut.catalog_digest);
  assert.equal(r1.multiCatOut.catalog_digest, r2.multiCatOut.catalog_digest);
  assert.ok(r1.selOut.related_judgments.every(rj => rj.handle_id === undefined && rj.expand_target === `judgment:${rj.id}`));
  assert.ok(r1.selOut.deferred_summary.items.every(it => it.handle_id === undefined && it.expand_target === `${it.kind}:${it.id}`));
  assert.ok(r1.ovOut.examples.every(ex => ex.handle_id === undefined && ex.expand_target === `example:${ex.id}`));
  assert.ok(r1.ovOut.shared_declarations.every(sd => sd.handle_id === undefined && sd.expand_target === `shared_declaration:${sd.id}`));

  // 3. composeMultiAssetCatalog defaults order='deterministic' when cacheStable: true
  const catA = { ...r1.catOut, asset: { ...r1.catOut.asset, asset_id: 'asset:alpha' } };
  const catB = { ...r1.catOut, asset: { ...r1.catOut.asset, asset_id: 'asset:zeta' } };
  const mcAB = composeMultiAssetCatalog([{ file: 'a.kdna', compact: catA }, { file: 'z.kdna', compact: catB }], { cacheStable: true });
  const mcBA = composeMultiAssetCatalog([{ file: 'z.kdna', compact: catB }, { file: 'a.kdna', compact: catA }], { cacheStable: true });
  assert.equal(JSON.stringify(mcAB), JSON.stringify(mcBA));
  assert.equal(mcAB.catalog_digest, mcBA.catalog_digest);

  // 4. Live Whitepaper 2.2.2 check when present in workspace
  const wpPath = path.resolve(__dirname, '../../../../kdna-work/kdna-work/coworker/data/samples/kdna-whitepaper-2.2.2.zh-CN.kdna');
  if (fs.existsSync(wpPath)) {
    const sectionContract = require('../../kdna-core/src/public-contract/sections/contract.json');
    const { admitSectionBytesNode, createNativeSectionByteReadAuthority } = require('../../kdna-core/src/public-contract/sections-bytes-node.js');
    const { admitSectionRequest, inspectWholeSectionSnapshot } = require('../../kdna-core/src/public-contract/sections-node.js');
    const { admitRetainedSectionRequest, createRetainedSectionReadAuthority, prepareRetainedSectionRead } = require('../../kdna-core/src/public-contract/retained-sections-node.js');
    const { readRetainedSection, createTrustedHostReadProvider } = require('../src/retained-sections-node.js');
    const nTuple = sectionContract.module.versionTuple;
    const adm = await admitSectionBytesNode(
      new Uint8Array(fs.readFileSync(wpPath)),
      admitSectionRequest({ request_id: 'wp:adm', tuple: structuredClone(nTuple), budget_bytes: 24 * 1024 * 1024, mode: 'whole_asset', selection: null, handle: null }),
      createNativeSectionByteReadAuthority(() => true),
    );
    assert.equal(adm.status, 'accepted');
    const wpAsset = inspectWholeSectionSnapshot(adm.snapshot).asset;
    const rAuth = createRetainedSectionReadAuthority(() => true);
    const readWp = async (mode, ids = null) => {
      const prep = await prepareRetainedSectionRead(
        adm.snapshot,
        admitRetainedSectionRequest({
          request_id: 'wp:' + crypto.randomUUID(),
          tuple: structuredClone(nTuple),
          budget_bytes: 24 * 1024 * 1024,
          mode,
          selection: ids ? { asset_id: wpAsset.asset_id, asset_version: wpAsset.asset_version, judgment_ids: ids } : null,
          handle: null,
        }).request,
        rAuth,
      );
      const rHost = createTrustedHostReadProvider({
        observe: ({ request: reqObj, preparation }) => ({
          host_id: 'host:wp-test', host_epoch: 'epoch:1', decision_id: 'dec:' + reqObj.request_id,
          operation_id: preparation.intent.operation_id, request_id: reqObj.request_id,
          request_digest: preparation.request_digest, origin: preparation.origin,
          intent_digest: preparation.intent_digest, asset: preparation.asset, tuple: preparation.tuple,
          scope: [...new Set([...preparation.intent.projection_node_ids, ...preparation.intent.descriptor_node_ids, ...preparation.intent.issuable_handle_scopes.flatMap(t => t.scope)])].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))),
          issued_at: 900, expires_at: 3600000, current_ms: 1000, decision: 'allow', policy_id: 'policy:wp-test',
        }),
        deliver: () => true,
      });
      return readRetainedSection(prep.prepared, rHost);
    };
    const wpOv1 = projectAssetOverview(await readWp('whole_asset'), { cacheStable: true });
    const wpOv2 = projectAssetOverview(await readWp('whole_asset'), { cacheStable: true });
    assert.equal(sha(wpOv1), sha(wpOv2), 'wp 2.2.2 overview cacheStable must be byte-identical');
    assert.equal(/retained-handle:|request_id|snapshot_id/.test(JSON.stringify(wpOv1)), false);
    const wpCat1 = compactReadResult(projectModelView(await readWp('catalog'), { mode: 'catalog' }), { cacheStable: true });
    const wpCat2 = compactReadResult(projectModelView(await readWp('catalog'), { mode: 'catalog' }), { cacheStable: true });
    assert.equal(sha(wpCat1), sha(wpCat2), 'wp 2.2.2 catalog cacheStable must be byte-identical');
    const twoIds = wpCat1.catalog.slice(0, 2).map(c => c.judgment_id);
    const wpSelRes1 = await readWp('exact_selection', twoIds);
    const wpSelRes2 = await readWp('exact_selection', twoIds);
    const wpSel1 = compactReadResult(projectModelView(wpSelRes1, { mode: 'exact_selection' }), { envelope: wpSelRes1, cacheStable: true });
    const wpSel2 = compactReadResult(projectModelView(wpSelRes2, { mode: 'exact_selection' }), { envelope: wpSelRes2, cacheStable: true });
    assert.equal(sha(wpSel1), sha(wpSel2), 'wp 2.2.2 exact_selection cacheStable must be byte-identical');
    assert.equal(/retained-handle:|request_id|snapshot_id/.test(JSON.stringify(wpSel1)), false);
  }
});

test('compact-view protects calibration reasons and decision_rule components across Tier-3 budget degradation, reduced closure peers, and sparse catalog routing hints', async () => {
  const { composeMultiAssetCatalog } = req('@aikdna/kdna-read/compact-view');
  const editCalibration = asset => {
    addMemberGraph(asset);
    const qa = asset.payload.judgments.find(j => j.id === 'qA');
    const qc = asset.payload.judgments.find(j => j.id === 'qC');
    // qA already has composite components including two Chinese 归结办法 (check-c3, complete-c3) plus 7 non-decision_rule components & plan/units.
    // Give conflict peer qC English criteria_comparison components including role: 'decision_rule' (plus verbose non-decision_rule components).
    qc.method = {
      method: { term: 'criteria_comparison' },
      components: [
        { id: 'qC-c1', method: { term: 'criteria_comparison' }, role: 'criterion', statement: 'WAL unshipped backlog threshold criteria.', material_refs: [] },
        { id: 'qC-c2', method: { term: 'criteria_comparison' }, role: 'comparison_method', statement: 'Compare active WAL backlog against 18% durability cap.', material_refs: [] },
        { id: 'qC-c3', method: { term: 'criteria_comparison' }, role: 'decision_rule', statement: 'Peer decision rule: halt cutover whenever WAL backlog exceeds threshold.', material_refs: [] },
      ],
      bindings: [],
    };
    asset.payload.reasons.push(
      { id: 'r-qa-support', role: 'support', judgment_ref: 'qA', statement: 'Long supporting prose. '.repeat(25).trim(), component_refs: [] },
      { id: 'r-qa-cal', role: 'calibration', judgment_ref: 'qA', statement: 'Calibration trigger: re-evaluate if error budget falls below 1%.', component_refs: [] },
      { id: 'r-qc-support', role: 'support', judgment_ref: 'qC', statement: 'Peer non-calibration support reason (should not leak onto peer).', component_refs: [] },
      { id: 'r-qc-cal', role: 'calibration', judgment_ref: 'qC', statement: 'Peer calibration trigger: invalidate override after incident closure.', component_refs: [] },
    );
    qa.reason_refs.push('r-qa-support', 'r-qa-cal');
    qc.reason_refs.push('r-qc-support', 'r-qc-cal');
  };

  // 1. Sparse has_calibration in catalog & composeMultiAssetCatalog
  const { asset: calAsset, admitted: calAdmitted } = prepared('complex', editCalibration);
  assert.equal(calAdmitted.status, 'accepted', JSON.stringify(calAdmitted));
  const calHost = countingHost();
  const calCatRes = await readBrowser(calAdmitted.snapshot, request(calAsset, 'catalog'), control, calHost.provider);
  const calCatMv = projectModelView(calCatRes, { mode: 'catalog' });
  const calCatCompact = compactReadResult(calCatMv, { envelope: calCatRes });
  const rowA = calCatCompact.catalog.find(c => c.judgment_id === 'qA');
  const rowB = calCatCompact.catalog.find(c => c.judgment_id === 'qB');
  const rowC = calCatCompact.catalog.find(c => c.judgment_id === 'qC');
  assert.equal(rowA.has_calibration, true);
  assert.equal(rowC.has_calibration, true);
  assert.equal(Object.hasOwn(rowB, 'has_calibration'), false, 'has_calibration must be sparse');
  assert.equal(calCatCompact.catalog_routing_summary.counts.calibration, 2);

  // Sparse zero check: asset with zero calibration reasons omits counts.calibration
  const { asset: plainAsset, admitted: plainAdmitted } = prepared('simple');
  const plainHost = countingHost();
  const plainCatRes = await readBrowser(plainAdmitted.snapshot, request(plainAsset, 'catalog'), control, plainHost.provider);
  const plainCatCompact = compactReadResult(projectModelView(plainCatRes, { mode: 'catalog' }), { envelope: plainCatRes });
  assert.equal(Object.hasOwn(plainCatCompact.catalog_routing_summary.counts, 'calibration'), false);
  const multiZero = composeMultiAssetCatalog([{ file: 'plain.kdna', compact: plainCatCompact }]);
  assert.equal(Object.hasOwn(multiZero.routing_summary.counts, 'calibration'), false);
  const multiWithCal = composeMultiAssetCatalog([
    { file: 'plain.kdna', compact: plainCatCompact },
    { file: 'cal.kdna', compact: calCatCompact },
  ]);
  assert.equal(multiWithCal.routing_summary.counts.calibration, 2);

  // 2. Reduced closure peer recovers decision_rule & calibration reason from rawEnv without mutating model-view.js keys
  const selRes = await readBrowser(calAdmitted.snapshot, request(calAsset, 'exact_selection', 'qA'), control, calHost.provider);
  const selMv = projectModelView(selRes, { mode: 'exact_selection' });
  const reducedPeer = selMv.content.closure.find(e => e.role === 'judgment' && e.target.id === 'qC');
  assert.equal(reducedPeer.state, 'reduced');
  assert.equal(Object.hasOwn(reducedPeer.value, 'method'), false, 'model-view.js reducedValue() keys remain untouched');

  const fullCompact = compactReadResult(selMv, { envelope: selRes });
  const peerQC = fullCompact.related_judgments.find(r => r.id === 'qC');
  assert.ok(peerQC, 'conflict peer qC must be present');
  assert.deepEqual(
    peerQC.body.method.components.map(c => c.id),
    ['qC-c3'],
    'reduced peer qC recovers decision_rule component from rawEnv while dropping non-decision_rule components',
  );
  const reasonIds = fullCompact.reasons.map(r => r.id);
  assert.ok(reasonIds.includes('r-qa-cal'), 'selected calibration reason preserved');
  assert.ok(reasonIds.includes('r-qa-support'), 'selected support reason present before budget degrade');
  assert.ok(reasonIds.includes('r-qc-cal'), 'reduced peer calibration reason recovered from rawEnv');
  assert.equal(reasonIds.includes('r-qc-support'), false, 'peer non-calibration support reason stays excluded');

  // 3. Extreme Tier-3 -> Tier-1 budget degradation preserves 100% of calibration reasons & decision_rule components
  let floorBytes;
  assert.throws(
    () => compactReadResult(selMv, { envelope: selRes, maxBytes: 100, budgetStrategy: 'degrade' }),
    err => {
      assert.equal(err.code, 'READ_BUDGET_INSUFFICIENT');
      floorBytes = err.floorBytes;
      return true;
    },
  );
  const degraded = compactReadResult(selMv, { envelope: selRes, maxBytes: floorBytes, budgetStrategy: 'degrade' });
  const degReasonIds = degraded.reasons.map(r => r.id);
  assert.deepEqual(degReasonIds.sort(), ['r-qa-cal', 'r-qc-cal'], 'only calibration reasons survive Tier-3 degradation');
  assert.equal(degReasonIds.includes('r-qa-support'), false, 'non-calibration support reason stripped in Tier 3');
  assert.ok(degraded.omitted_fields.includes('reasons:non_calibration'));
  assert.deepEqual(
    degraded.judgments[0].body.method.components.map(c => c.id),
    ['check-c3', 'complete-c3'],
    'Chinese 归结办法 decision_rule components survive Tier-3 degradation while units/plan/other components strip',
  );
  assert.equal(degraded.judgments[0].body.method.units, undefined);
  assert.equal(degraded.judgments[0].body.method.plan, undefined);
  const degPeerQC = degraded.related_judgments.find(r => r.id === 'qC');
  assert.deepEqual(degPeerQC.body.method.components.map(c => c.id), ['qC-c3'], 'peer English decision_rule survives Tier-1 floor');
});

test('composeMultiAssetSelection + wireDedup: true preserves Tier-0 declarations, reasons, decision_rule, mixed trust badges, and colliding cross-asset IDs', async () => {
  const {
    composeMultiAssetSelection,
    MULTI_SELECTION_CONTRACT,
    WIRE_DEDUP_CONTRACT,
    compactTrustBadge,
  } = req('@aikdna/kdna-read/compact-view');

  // 1. compactTrustBadge covers mixed trust regimes cleanly
  assert.equal(compactTrustBadge(null), 'unsigned');
  assert.equal(compactTrustBadge({ signature_status: 'absent' }), 'unsigned');
  assert.equal(compactTrustBadge({ signature_status: 'verified_self_key' }), 'self_signed');
  assert.equal(compactTrustBadge({ signature_status: 'self_signed' }), 'self_signed');
  assert.equal(compactTrustBadge({ signature_status: 'verified_pinned_key' }), 'verified');
  assert.equal(
    compactTrustBadge({ signature_status: 'verified_pinned_key', key_fingerprint: 'sha256:abcdef1234567890' }),
    'verified:abcdef123456',
  );
  assert.equal(compactTrustBadge({ signature_status: 'invalid' }), 'invalid');

  // 2. Two distinct assets sharing the SAME judgment ID ('floor:billing-01') with mixed trust, declarations, calibration & decision_rule
  const makeAssetFixture = (assetId, statement, trustStatus, keyFp) => ({
    precedence_notice: REALITY_FIRST_PREAMBLE,
    compact: COMPACT_READ_CONTRACT,
    view_contract: MODEL_VIEW_CONTRACT,
    view: 'body',
    status: 'ready',
    asset: {
      asset_id: assetId,
      asset_version: '1.0.0',
      judgment_version: '1.0.0',
      title: `Title for ${assetId}`,
      summary: 'Verbose summary already attested by catalog.',
      languages: ['en'],
      history: { coverage: 'complete', revision_count: 2 },
    },
    trust: {
      action_authorization: 'not_evaluated',
      confirmation: 'claimed_unverified',
      signature_status: trustStatus,
      ...(keyFp ? { key_fingerprint: keyFp } : {}),
    },
    attested: { A: 'sha256:' + (assetId.endsWith('a') ? 'a' : 'b').repeat(64) },
    sections: [{ id: 'sec:1', number: '1', title: 'Section 1', range: '#1' }],
    judgments: [
      {
        id: 'floor:billing-01',
        focus: 'What is the billing floor?',
        body: {
          subject: { actor_ids: ['actor:owner'], statement: 'What is the billing floor?' },
          scope: { statement: 'Invoicing external clients.' },
          answer_kind: 'conclusion',
          form: 'conclusion',
          core_expression: { kind: 'authored', statement },
          method: {
            method: { term: 'experience' },
            components: [
              { id: 'comp:bill:rule', method: { term: 'experience' }, role: 'decision_rule', statement: 'Always require signed PO before billing.', material_refs: [] },
            ],
          },
          reason_refs: ['r:bill:1', 'r:bill:cal'],
          boundaries: {
            state: 'provided',
            value: [
              { id: 'b:bill:ref', effect: 'limit', statement: 'Applies to commercial contracts.' },
              { id: 'b:bill:unref', effect: 'limit', statement: 'No verbal overrides.' },
            ],
          },
          exceptions: {
            state: 'provided',
            value: [
              { id: 'ex:bill:1', boundary_ref: 'b:bill:ref', statement: 'Emergency escrow exception.', when: { kind: 'condition', id: 'cond:escrow' } },
            ],
          },
          misuse: {
            state: 'provided',
            value: [{ id: 'm:bill:1', statement: 'Never waive billing floor for sprint convenience.' }],
          },
        },
      },
    ],
    loaded_judgment_ids: ['floor:billing-01'],
    declarations: {
      highest_question: { state: 'provided', value: 'Which billing rules govern?' },
      boundaries: { state: 'provided', value: [{ id: 'b:asset:1', effect: 'limit', statement: 'Asset-wide hard boundary.' }] },
      misuse: { state: 'provided', value: [{ id: 'm:asset:1', statement: 'Asset-wide misuse warning.' }] },
      exceptions: [{ id: 'ex:asset:1', statement: 'Asset-wide exception.' }],
      conditions: [{ id: 'cond:escrow', expression: { kind: 'interpreted', statement: 'Escrow funded.' } }],
      shared_declarations: [
        { id: 'sd:vo', kind: 'value_order', value: ['Safety first'] },
        { id: 'sd:role', kind: 'role', statement: 'Principal reviewer role must stay intact.' },
        { id: 'sd:wv', kind: 'worldview', deferred: true },
      ],
    },
    relationships: [
      { id: 'rel:1', kind: { term: 'conflict' }, participants: [{ role: 'side_a', judgment_ref: 'floor:billing-01' }, { role: 'side_b', judgment_ref: 'floor:billing-02' }], statement: 'Billing brake.' },
    ],
    reasons: [
      { id: 'r:bill:1', role: 'support', judgment_ref: 'floor:billing-01', statement: 'Standard invoice protection. '.repeat(25).trim(), component_refs: ['comp:bill:rule'] },
      { id: 'r:bill:cal', role: 'calibration', judgment_ref: 'floor:billing-01', statement: 'Recalibrate if contract currency changes.', component_refs: [] },
    ],
    local_restrictions: [{ role: 'boundary', owner: { kind: 'judgment', id: 'floor:billing-01' }, value: { id: 'lr:1', statement: 'Local restriction intact.' } }],
    truncated: true,
    omitted_fields: ['worldview'],
    full_read_hint: 'Expand deferred targets.',
    request_id: 'cli:inner-1',
    snapshot_id: 'section-snapshot:inner-1',
  });

  const aCompact = makeAssetFixture('asset:layer-a', 'Layer A hard floor: net-15.', 'verified_pinned_key', 'sha256:1122334455667788');
  const bCompact = makeAssetFixture('asset:layer-b', 'Layer B draft preference: net-30.', 'absent', null);
  const catalogDigest = 'sha256:' + 'c'.repeat(64);

  const batch = composeMultiAssetSelection(
    [{ compact: bCompact }, { compact: aCompact }],
    { wireDedup: true, cacheStable: true, catalogDigest },
  );

  assert.equal(batch.multi_asset, MULTI_SELECTION_CONTRACT);
  assert.equal(batch.wire, WIRE_DEDUP_CONTRACT);
  assert.equal(batch.catalog_digest, catalogDigest);
  assert.equal(batch.precedence_notice, REALITY_FIRST_PREAMBLE);
  assert.equal(batch.asset_count, 2);
  assert.equal(Object.hasOwn(batch, 'request_id'), false);
  assert.equal(Object.hasOwn(batch, 'snapshot_ids'), false);

  // Deterministic ordering keeps colliding IDs strictly isolated under distinct assets[] entries
  assert.deepEqual(batch.assets.map(a => a.asset_id), ['asset:layer-a', 'asset:layer-b']);
  assert.deepEqual(batch.assets.map(a => a.trust_badge), ['verified:112233445566', 'unsigned']);
  assert.equal(batch.assets[0].judgments[0].id, 'floor:billing-01');
  assert.equal(batch.assets[1].judgments[0].id, 'floor:billing-01');
  assert.equal(batch.assets[0].judgments[0].body.statement, 'Layer A hard floor: net-15.');
  assert.equal(batch.assets[1].judgments[0].body.statement, 'Layer B draft preference: net-30.');

  const aOut = batch.assets[0];
  // Envelope dedup when catalogDigest is present
  assert.equal(Object.hasOwn(aOut, 'sections'), false);
  assert.equal(Object.hasOwn(aOut, 'asset'), false);
  assert.equal(Object.hasOwn(aOut, 'trust'), false);
  assert.equal(Object.hasOwn(aOut, 'attested'), false);
  assert.equal(Object.hasOwn(aOut.declarations, 'highest_question'), false);
  assert.equal(aOut.declarations.shared_declarations.some(sd => sd.kind === 'value_order'), false);
  assert.equal(aOut.declarations.shared_declarations.some(sd => sd.kind === 'role'), true, 'non-value_order role shared_declaration preserved');

  // Hard Safety Invariant: declarations.{boundaries,misuse,exceptions,conditions}, local_restrictions, loaded_judgment_ids, reasons (incl calibration), decision_rule, relationships
  assert.deepEqual(aOut.declarations.boundaries, ['Asset-wide hard boundary.']);
  assert.deepEqual(aOut.declarations.misuse, ['Asset-wide misuse warning.']);
  assert.equal(aOut.declarations.exceptions.length, 1);
  assert.equal(aOut.declarations.conditions.length, 1);
  assert.equal(aOut.local_restrictions.length, 1);
  assert.deepEqual(aOut.loaded_judgment_ids, ['floor:billing-01']);

  const jBody = aOut.judgments[0].body;
  assert.equal(Object.hasOwn(jBody, 'core_expression'), false);
  assert.equal(Object.hasOwn(jBody, 'form'), false);
  assert.equal(Object.hasOwn(jBody, 'answer_kind'), false);
  assert.equal(Object.hasOwn(jBody, 'reason_refs'), false);
  assert.equal(jBody.scope, 'Invoicing external clients.');
  assert.deepEqual(aOut.subject_actors, ['actor:owner']);
  // Referenced boundary retains id; unreferenced default-limit boundary becomes bare string
  assert.equal(jBody.boundaries[0].id, 'b:bill:ref');
  assert.equal(jBody.boundaries[1], 'No verbal overrides.');
  assert.deepEqual(jBody.misuse, ['Never waive billing floor for sprint convenience.']);
  assert.equal(jBody.method.term, 'experience');
  assert.equal(jBody.method.components[0].role, 'decision_rule');
  assert.equal(Object.hasOwn(jBody.method.components[0], 'method'), false);
  assert.equal(jBody.reasons[0], 'Standard invoice protection. '.repeat(25).trim());
  assert.equal(jBody.reasons[1].role, 'calibration');
  assert.equal(jBody.reasons[1].statement, 'Recalibrate if contract currency changes.');
  assert.equal(aOut.relationships[0].kind, 'conflict');
  assert.deepEqual(aOut.relationships[0].participants, ['side_a:floor:billing-01', 'side_b:floor:billing-02']);

  // Batch budgetStrategy degrade preserves calibration & decision_rule & Tier-0 declarations
  const fullBatchBytes = Buffer.byteLength(JSON.stringify(batch), 'utf8');
  const degBatch = composeMultiAssetSelection(
    [{ compact: bCompact }, { compact: aCompact }],
    { wireDedup: true, cacheStable: true, catalogDigest, maxBytes: fullBatchBytes - 200, budgetStrategy: 'degrade' },
  );
  assert.equal(degBatch.truncation_diagnostic.code, 'READ_COMPACT_DEGRADED');
  assert.equal(degBatch.assets[0].judgments[0].body.reasons.some(r => r?.role === 'calibration'), true);
  assert.equal(degBatch.assets[0].judgments[0].body.method.components.some(c => c.role === 'decision_rule'), true);
  assert.deepEqual(degBatch.assets[0].declarations.boundaries, ['Asset-wide hard boundary.']);
  assert.deepEqual(degBatch.assets[0].declarations.misuse, ['Asset-wide misuse warning.']);
});

test('red-team regression fixes: wireDedup Tier-0 value_order/highest_question, budget qualifier-material floor & floorBytes fixed-point, post-degrade catalog_digest, handle_id preservation, reason_refs closure, and stripVolatileDeep undefined hygiene', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const {
    composeMultiAssetCatalog,
    composeMultiAssetSelection,
    stripVolatileKeysFromAssetEntry,
    sha256JcsDigest,
  } = req('@aikdna/kdna-read/compact-view');
  const omitKey = (obj, key) => Object.fromEntries(Object.entries(obj).filter(([k]) => k !== key));

  // [P0-1] wireDedup without catalogDigest preserves Tier-0 value_order & highest_question;
  //        wireDedup WITH catalogDigest omits ONLY catalog-rendered pure asset-level value_order
  //        and NEVER drops judgment-level or extra-field value_order!
  const makeP01Fixture = (assetId) => ({
    precedence_notice: REALITY_FIRST_PREAMBLE,
    compact: COMPACT_READ_CONTRACT,
    view_contract: MODEL_VIEW_CONTRACT,
    view: 'body',
    status: 'ready',
    asset: { asset_id: assetId, asset_version: '1.0.0', judgment_version: '1.0.0', title: assetId },
    trust: { action_authorization: 'not_evaluated', confirmation: 'claimed_unverified', signature_status: 'absent' },
    attested: { A: 'sha256:' + 'a'.repeat(64) },
    sections: [{ id: 'sec:1', number: '1', title: 'Core', range: '#1' }],
    judgments: [
      {
        id: 'j:1',
        focus: 'Billing floor?',
        handle_id: 'retained-handle:j1-live',
        body: {
          core_expression: {
            kind: 'authored',
            statement: 'Require signed PO before invoicing.',
            qualification_refs: [{ kind: 'material', id: 'mat:qual-1' }],
          },
          reason_refs: ['r:inlined', 'r:loose-ref', 'r:missing-external'],
        },
      },
    ],
    related_judgments: [
      {
        id: 'j:peer-brake',
        focus: 'Peer conflict brake?',
        handle_id: 'retained-handle:peer-live',
        body: {
          core_expression: {
            kind: 'authored',
            statement: 'Escalate if counterparty lacks legal entity verification.',
            qualification_refs: [{ kind: 'material', id: 'mat:peer-qual' }],
          },
          reason_refs: ['r:peer-cal'],
        },
      },
    ],
    relationships: [
      {
        id: 'rel:brake',
        kind: { term: 'conflict' },
        participants: [
          { role: 'side_a', judgment_ref: 'j:1' },
          { role: 'side_b', judgment_ref: 'j:peer-brake' },
        ],
        statement: 'Brake conflict.',
      },
    ],
    reasons: [
      { id: 'r:inlined', role: 'support', judgment_ref: 'j:1', statement: 'Long background rationale. '.repeat(20).trim(), component_refs: [] },
      { id: 'r:loose-ref', role: 'support', statement: 'Cross-cutting loose rationale without judgment_ref.' },
      { id: 'r:peer-cal', role: 'calibration', judgment_ref: 'j:peer-brake', statement: 'Peer calibration trigger.' },
    ],
    materials: [
      { id: 'mat:qual-1', kind: 'premise', statement: 'Qualified contract annex for selected judgment.' },
      { id: 'mat:peer-qual', kind: 'premise', statement: 'Qualified annex for conflict peer.' },
      { id: 'mat:bg-1', kind: 'background', statement: 'Expendable background memo. '.repeat(20).trim() },
    ],
    examples: [{ id: 'ex:1', statement: 'Expendable example. '.repeat(20).trim() }],
    loaded_judgment_ids: ['j:1', 'j:peer-brake'],
    declarations: {
      highest_question: { state: 'provided', value: 'Which billing floors are unwaivable?' },
      boundaries: { state: 'provided', value: [{ id: 'b:1', effect: 'limit', statement: 'Commercial contracts only.' }] },
      misuse: { state: 'provided', value: [{ id: 'm:1', statement: 'Never waive for convenience.' }] },
      shared_declarations: [
        { id: 'sd:vo-asset', kind: 'value_order', name: 'Asset Values', value: ['Safety > Speed'] },
        { id: 'sd:vo-asset-explicit', kind: 'value_order', applies_to: { kind: 'asset' }, value: ['Durability > Throughput'] },
        { id: 'sd:vo-judgment', kind: 'value_order', applies_to: { kind: 'judgments', judgment_refs: ['j:1'] }, value: ['Signed PO > Verbal OK'] },
        { id: 'sd:vo-extra', kind: 'value_order', applies_to: { kind: 'asset' }, value: ['Audit > Convenience'], rationale: 'Extra non-catalog rationale.' },
        { id: 'sd:role', kind: 'role', statement: 'Principal reviewer.' },
        { id: 'sd:wv', kind: 'worldview', deferred: true, handle_id: 'retained-handle:wv-live' },
      ],
    },
    deferred_summary: {
      items: [{ kind: 'example', id: 'ex:def', handle_id: 'retained-handle:def-live' }],
    },
    truncated: true,
    omitted_fields: ['worldview'],
    request_id: 'cli:p01-inner',
    snapshot_id: 'section-snapshot:p01-inner',
  });

  // P0-1a: multi-asset wireDedup WITHOUT catalogDigest preserves highest_question & ALL value_order
  const noCatBatch = composeMultiAssetSelection(
    [{ compact: makeP01Fixture('asset:p01') }],
    { wireDedup: true, cacheStable: true },
  );
  assert.deepEqual(
    noCatBatch.assets[0].declarations.highest_question,
    { state: 'provided', value: 'Which billing floors are unwaivable?' },
    'wireDedup without catalogDigest must preserve highest_question',
  );
  const noCatSdIds = noCatBatch.assets[0].declarations.shared_declarations.map(sd => sd.id);
  assert.ok(noCatSdIds.includes('sd:vo-asset'), 'wireDedup without catalogDigest must preserve asset value_order');
  assert.ok(noCatSdIds.includes('sd:vo-asset-explicit'), 'wireDedup without catalogDigest must preserve explicit asset value_order');
  assert.ok(noCatSdIds.includes('sd:vo-judgment'), 'wireDedup without catalogDigest must preserve judgment value_order');
  assert.ok(noCatSdIds.includes('sd:vo-extra'), 'wireDedup without catalogDigest must preserve extra-field value_order');
  assert.ok(noCatSdIds.includes('sd:role'), 'wireDedup without catalogDigest must preserve role');

  // P0-1b: multi-asset wireDedup WITH catalogDigest omits ONLY pure asset-level value_order & highest_question,
  //        preserving judgment-level value_order and extra-field value_order
  const withCatBatch = composeMultiAssetSelection(
    [{ compact: makeP01Fixture('asset:p01') }],
    { wireDedup: true, cacheStable: true, catalogDigest: 'sha256:' + 'f'.repeat(64) },
  );
  assert.equal(Object.hasOwn(withCatBatch.assets[0].declarations, 'highest_question'), false);
  const withCatSdIds = withCatBatch.assets[0].declarations.shared_declarations.map(sd => sd.id);
  assert.equal(withCatSdIds.includes('sd:vo-asset'), false, 'catalog-rendered asset value_order deduped with catalogDigest');
  assert.equal(withCatSdIds.includes('sd:vo-asset-explicit'), false, 'catalog-rendered explicit asset value_order deduped with catalogDigest');
  assert.ok(withCatSdIds.includes('sd:vo-judgment'), 'judgment-level value_order MUST survive wireDedup even with catalogDigest');
  assert.ok(withCatSdIds.includes('sd:vo-extra'), 'value_order with extra non-catalog fields MUST survive wireDedup even with catalogDigest');
  assert.ok(withCatSdIds.includes('sd:role'), 'role shared_declaration MUST survive');
  assert.equal(withCatSdIds.includes('sd:wv'), false, 'deferred worldview stub omitted with catalogDigest');

  // P0-1c: single-asset compactReadResult({ wireDedup: true }) without catalogDigest also preserves highest_question & value_order
  const { asset: sAsset, admitted: sAdmitted } = prepared('complex', asset => {
    addMemberGraph(asset);
    asset.payload.shared_declarations.push(
      { id: 'sd-vo-asset', kind: 'value_order', name: 'Values', subject: { actor_ids: [asset.payload.actors[0].id], statement: 'Values.' }, applies_to: { kind: 'asset' }, value: ['Safety first'] },
      { id: 'sd-vo-judg', kind: 'value_order', name: 'J Values', subject: { actor_ids: [asset.payload.actors[0].id], statement: 'J Values.' }, applies_to: { kind: 'judgments', judgment_refs: ['qA'] }, value: ['Precision > Speed'] },
    );
  });
  assert.equal(sAdmitted.status, 'accepted', JSON.stringify(sAdmitted));
  const sHost = countingHost();
  const sSelRes = await readBrowser(sAdmitted.snapshot, request(sAsset, 'exact_selection', 'qA'), control, sHost.provider);
  const sSelMv = projectModelView(sSelRes, { mode: 'exact_selection' });
  const singleWireNoCat = compactReadResult(sSelMv, { envelope: sSelRes, wireDedup: true, cacheStable: true });
  assert.ok(singleWireNoCat.declarations.shared_declarations.some(sd => sd.id === 'sd-vo-asset'));
  assert.ok(singleWireNoCat.declarations.shared_declarations.some(sd => sd.id === 'sd-vo-judg'));
  const singleWireWithCat = compactReadResult(sSelMv, { envelope: sSelRes, wireDedup: true, cacheStable: true, catalogDigest: 'sha256:' + 'e'.repeat(64) });
  assert.equal(singleWireWithCat.declarations.shared_declarations.some(sd => sd.id === 'sd-vo-asset'), false);
  assert.equal(singleWireWithCat.declarations.shared_declarations.some(sd => sd.id === 'sd-vo-judg'), true);

  // [P1-2] collectWire2References preserves reason IDs whenever reason_refs remain (partial, loose, peer)
  const p01Asset = noCatBatch.assets[0];
  assert.deepEqual(p01Asset.judgments[0].body.reason_refs, ['r:inlined', 'r:loose-ref', 'r:missing-external']);
  const inlinedR = p01Asset.judgments[0].body.reasons.find(r => typeof r === 'object' && r.id === 'r:inlined');
  assert.ok(inlinedR, 'partially-referenced inlined reason must keep its id so body.reason_refs never dangles');
  const looseR = p01Asset.reasons.find(r => r.id === 'r:loose-ref');
  assert.ok(looseR, 'loose reason referenced by j.body.reason_refs must keep its id');
  assert.deepEqual(p01Asset.related_judgments[0].body.reason_refs, ['r:peer-cal']);
  const peerCalR = p01Asset.reasons.find(r => r.id === 'r:peer-cal');
  assert.ok(peerCalR, 'peer calibration reason referenced by related_judgments[].body.reason_refs must keep its id');

  // [P0-2] applyMultiSelectionBudget Tier 4 protects qualification_refs materials (both selected & peer)
  //        AND floorBytes converges to an exact fixed point so retrying with maxBytes: err.floorBytes ALWAYS succeeds!
  let multiSelFloor;
  assert.throws(
    () => composeMultiAssetSelection([{ compact: makeP01Fixture('asset:p02') }], { wireDedup: true, cacheStable: true, maxBytes: 9, budgetStrategy: 'degrade' }),
    err => {
      assert.equal(err.code, 'READ_BUDGET_INSUFFICIENT');
      multiSelFloor = err.floorBytes;
      return true;
    },
  );
  const retriedSel = composeMultiAssetSelection(
    [{ compact: makeP01Fixture('asset:p02') }],
    { wireDedup: true, cacheStable: true, maxBytes: multiSelFloor, budgetStrategy: 'degrade' },
  );
  assert.ok(Buffer.byteLength(JSON.stringify(retriedSel), 'utf8') <= multiSelFloor, 'retrying with maxBytes: err.floorBytes must succeed within budget');
  assert.equal(retriedSel.truncation_diagnostic.actual_bytes, Buffer.byteLength(JSON.stringify(retriedSel), 'utf8'));
  const keptMatIds = (retriedSel.assets[0].materials ?? []).map(m => m.id).sort();
  assert.deepEqual(keptMatIds, ['mat:peer-qual', 'mat:qual-1'], 'Tier 4 MUST preserve qualification_refs materials while dropping mat:bg-1');
  assert.equal(retriedSel.assets[0].examples, undefined, 'Tier 4 drops examples');

  // [P0-2 + P0-3] Single-asset & multi-asset catalog_digest recomputed AFTER budget degradation,
  //               AND applyMultiCatalogBudget floorBytes converges so maxBytes: err.floorBytes retry succeeds 100%!
  const sCatRes = await readBrowser(sAdmitted.snapshot, request(sAsset, 'catalog'), control, sHost.provider);
  const sCatMv = projectModelView(sCatRes, { mode: 'catalog' });
  const longOrientation = { summary: 'Long expendable orientation summary for Tier-5 catalog budget degradation testing. '.repeat(8).trim() };
  const sCatFull = compactReadResult(sCatMv, { envelope: sCatRes, orientation: longOrientation, cacheStable: true });
  assert.equal(sha256JcsDigest(omitKey(sCatFull, 'catalog_digest')), sCatFull.catalog_digest, 'undegraded single catalog_digest matches');
  const sCatFullBytes = Buffer.byteLength(JSON.stringify(sCatFull), 'utf8');
  const sCatDeg = compactReadResult(sCatMv, { envelope: sCatRes, orientation: longOrientation, cacheStable: true, maxBytes: sCatFullBytes - 150, budgetStrategy: 'degrade' });
  assert.equal(sCatDeg.truncation_diagnostic.code, 'READ_COMPACT_DEGRADED');
  assert.equal(Buffer.byteLength(JSON.stringify(sCatDeg), 'utf8'), sCatDeg.truncation_diagnostic.actual_bytes);
  assert.ok(Buffer.byteLength(JSON.stringify(sCatDeg), 'utf8') <= sCatFullBytes - 150);
  assert.equal(
    sha256JcsDigest(omitKey(sCatDeg, 'catalog_digest')),
    sCatDeg.catalog_digest,
    'single-asset degraded catalog_digest MUST match final degraded payload',
  );

  // Live Whitepaper 2.2.2 degraded catalog_digest verification when available
  const wpPath = path.resolve(__dirname, '../../../../kdna-work/kdna-work/coworker/data/samples/kdna-whitepaper-2.2.2.zh-CN.kdna');
  if (fs.existsSync(wpPath)) {
    const sectionContract = require('../../kdna-core/src/public-contract/sections/contract.json');
    const { admitSectionBytesNode, createNativeSectionByteReadAuthority } = require('../../kdna-core/src/public-contract/sections-bytes-node.js');
    const { admitSectionRequest } = require('../../kdna-core/src/public-contract/sections-node.js');
    const { admitRetainedSectionRequest, createRetainedSectionReadAuthority, prepareRetainedSectionRead } = require('../../kdna-core/src/public-contract/retained-sections-node.js');
    const { readRetainedSection, createTrustedHostReadProvider } = require('../src/retained-sections-node.js');
    const nTuple = sectionContract.module.versionTuple;
    const adm = await admitSectionBytesNode(
      new Uint8Array(fs.readFileSync(wpPath)),
      admitSectionRequest({ request_id: 'wp:p03:adm', tuple: structuredClone(nTuple), budget_bytes: 24 * 1024 * 1024, mode: 'whole_asset', selection: null, handle: null }),
      createNativeSectionByteReadAuthority(() => true),
    );
    const prep = await prepareRetainedSectionRead(
      adm.snapshot,
      admitRetainedSectionRequest({ request_id: 'wp:p03:cat', tuple: structuredClone(nTuple), budget_bytes: 24 * 1024 * 1024, mode: 'catalog', selection: null, handle: null }).request,
      createRetainedSectionReadAuthority(() => true),
    );
    const wpCatEnv = await readRetainedSection(prep.prepared, createTrustedHostReadProvider({
      observe: ({ request: reqObj, preparation }) => ({
        host_id: 'host:p03', host_epoch: 'epoch:1', decision_id: 'dec:p03', operation_id: preparation.intent.operation_id,
        request_id: reqObj.request_id, request_digest: preparation.request_digest, origin: preparation.origin,
        intent_digest: preparation.intent_digest, asset: preparation.asset, tuple: preparation.tuple,
        scope: [...new Set([...preparation.intent.projection_node_ids, ...preparation.intent.descriptor_node_ids, ...preparation.intent.issuable_handle_scopes.flatMap(t => t.scope)])].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))),
        issued_at: 900, expires_at: 3600000, current_ms: 1000, decision: 'allow', policy_id: 'policy:p03',
      }),
      deliver: () => true,
    }));
    const wpMv = projectModelView(wpCatEnv, { mode: 'catalog' });
    const wpFull = compactReadResult(wpMv, { envelope: wpCatEnv, cacheStable: true });
    const wpFullBytes = Buffer.byteLength(JSON.stringify(wpFull), 'utf8');
    const wpDeg = compactReadResult(wpMv, { envelope: wpCatEnv, cacheStable: true, maxBytes: wpFullBytes - 200, budgetStrategy: 'degrade' });
    assert.equal(wpDeg.truncation_diagnostic.code, 'READ_COMPACT_DEGRADED');
    assert.equal(sha256JcsDigest(omitKey(wpDeg, 'catalog_digest')), wpDeg.catalog_digest, 'wp 2.2.2 degraded catalog_digest must verify');
  }

  // Multi-asset catalog degrade: catalog_digest recomputed AND floorBytes fixed-point retry succeeds
  const multiCatEntries = [
    { file: 'a.kdna', compact: { ...sCatFull, asset: { ...sCatFull.asset, asset_id: 'asset:mc-a', summary: 'Summary A. '.repeat(25) } } },
    { file: 'b.kdna', compact: { ...sCatFull, asset: { ...sCatFull.asset, asset_id: 'asset:mc-b', summary: 'Summary B. '.repeat(25) } } },
  ];
  const mcFull = composeMultiAssetCatalog(multiCatEntries, { cacheStable: true });
  const mcFullBytes = Buffer.byteLength(JSON.stringify(mcFull), 'utf8');
  const mcDeg = composeMultiAssetCatalog(multiCatEntries, { cacheStable: true, maxBytes: mcFullBytes - 300, budgetStrategy: 'degrade' });
  assert.equal(mcDeg.truncation_diagnostic.code, 'READ_COMPACT_DEGRADED');
  assert.equal(Buffer.byteLength(JSON.stringify(mcDeg), 'utf8'), mcDeg.truncation_diagnostic.actual_bytes);
  assert.equal(
    sha256JcsDigest(omitKey(mcDeg, 'catalog_digest')),
    mcDeg.catalog_digest,
    'multi-asset degraded catalog_digest MUST match final degraded payload',
  );
  let mcFloor;
  assert.throws(
    () => composeMultiAssetCatalog(multiCatEntries, { cacheStable: true, maxBytes: 9, budgetStrategy: 'degrade' }),
    err => {
      assert.equal(err.code, 'READ_BUDGET_INSUFFICIENT');
      mcFloor = err.floorBytes;
      return true;
    },
  );
  const mcRetried = composeMultiAssetCatalog(multiCatEntries, { cacheStable: true, maxBytes: mcFloor, budgetStrategy: 'degrade' });
  assert.ok(Buffer.byteLength(JSON.stringify(mcRetried), 'utf8') <= mcFloor, 'multi-asset catalog retry with maxBytes: err.floorBytes must succeed');
  assert.equal(sha256JcsDigest(omitKey(mcRetried, 'catalog_digest')), mcRetried.catalog_digest);

  // [P1-1] cacheStable: false + includeHandles: true MUST preserve handle_id (only strip when cacheStable: true or includeHandles: false)
  const selWithHandles = composeMultiAssetSelection(
    [{ compact: makeP01Fixture('asset:handles') }],
    { cacheStable: false, includeHandles: true, wireDedup: false },
  );
  assert.equal(selWithHandles.assets[0].judgments[0].handle_id, 'retained-handle:j1-live');
  assert.equal(selWithHandles.assets[0].related_judgments[0].handle_id, 'retained-handle:peer-live');
  assert.equal(selWithHandles.assets[0].deferred_summary.items[0].handle_id, 'retained-handle:def-live');
  const selNoHandles = composeMultiAssetSelection(
    [{ compact: makeP01Fixture('asset:handles') }],
    { cacheStable: false, includeHandles: false, wireDedup: false },
  );
  assert.equal(Object.hasOwn(selNoHandles.assets[0].judgments[0], 'handle_id'), false);
  assert.equal(Object.hasOwn(selNoHandles.assets[0].deferred_summary.items[0], 'handle_id'), false);
  const selCacheStable = composeMultiAssetSelection(
    [{ compact: makeP01Fixture('asset:handles') }],
    { cacheStable: true, includeHandles: true, wireDedup: false },
  );
  assert.equal(Object.hasOwn(selCacheStable.assets[0].judgments[0], 'handle_id'), false);
  assert.equal(selCacheStable.assets[0].deferred_summary.items[0].expand_target, 'example:ex:def');
  const catWithHandles = composeMultiAssetCatalog(
    [{ file: 'h.kdna', compact: { ...sCatFull, deferred_summary: { items: [{ kind: 'example', id: 'ex:1', handle_id: 'retained-handle:cat-live' }] } } }],
    { cacheStable: false, includeHandles: true },
  );
  assert.equal(catWithHandles.assets[0].deferred_summary.items[0].handle_id, 'retained-handle:cat-live');

  // [P1-3] stripVolatileDeep omits undefined property values so sha256JcsDigest never throws INVALID_JSON
  const strippedUndef = stripVolatileKeysFromAssetEntry({
    a: 1,
    b: undefined,
    nested: { ok: 'yes', missing: undefined, arr: [1, undefined, 'x'] },
    request_id: 'req:strip-me',
  });
  assert.equal(Object.hasOwn(strippedUndef.cleaned, 'b'), false);
  assert.equal(Object.hasOwn(strippedUndef.cleaned.nested, 'missing'), false);
  assert.deepEqual(strippedUndef.cleaned.nested.arr, [1, null, 'x']);
  assert.match(sha256JcsDigest(strippedUndef.cleaned), /^sha256:[0-9a-f]{64}$/);
});
