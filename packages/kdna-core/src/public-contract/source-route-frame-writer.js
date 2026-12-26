'use strict';
const {deflateRawSync}=require('node:zlib');
const C=require('./section-common.js'), Codec=require('./section-scope-codec.js');
const {LIMITS}=require('./section-container.js');
const encoder=new (require('cbor-x/index-no-eval').Encoder)({useRecords:false,mapsAsObjects:true,structuredClone:false,alwaysUseFloat:true});
function normalizeCompressionOptions(options={}){
  if(options===undefined||options===null)return {tier0:true,tier1:true,deflateLevel:6,minFrameCompressBytes:128};
  if(typeof options!=='object'||Array.isArray(options))C.strict.reject('READ_INPUT_INVALID');
  if(options.uncompressed!==undefined&&typeof options.uncompressed!=='boolean')C.strict.reject('READ_INPUT_INVALID');
  if(options.tier1!==undefined&&typeof options.tier1!=='boolean')C.strict.reject('READ_INPUT_INVALID');
  if(options.tier0!==undefined&&typeof options.tier0!=='boolean')C.strict.reject('READ_INPUT_INVALID');
  if(options.deflateNonSection!==undefined&&typeof options.deflateNonSection!=='boolean')C.strict.reject('READ_INPUT_INVALID');
  const uncompressed=options.uncompressed===true;
  const hasExplicitCompression=options.compression!==undefined;
  if(hasExplicitCompression&&!['none','rfc0024-tier0','rfc0024-tier1'].includes(options.compression))C.strict.reject('READ_INPUT_INVALID');
  const hasExplicitFrameCompression=options.frameCompression!==undefined;
  if(hasExplicitFrameCompression&&!['none','deflate-raw'].includes(options.frameCompression))C.strict.reject('READ_INPUT_INVALID');
  if(uncompressed&&(options.compression==='rfc0024-tier0'||options.compression==='rfc0024-tier1'||options.frameCompression==='deflate-raw'||options.tier1===true||options.tier0===true||options.deflateNonSection===true))C.strict.reject('READ_INPUT_INVALID');
  const compression=hasExplicitCompression
    ?options.compression
    :uncompressed
      ?'none'
      :options.tier1===true||options.frameCompression==='deflate-raw'
        ?'rfc0024-tier1'
        :options.tier1===false||options.frameCompression==='none'
          ?(options.tier0===true||options.deflateNonSection===true?'rfc0024-tier0':'none')
          :options.tier0===true||options.deflateNonSection===true
            ?'rfc0024-tier0'
            :'rfc0024-tier1';
  const frameCompression=hasExplicitFrameCompression?options.frameCompression:(compression==='rfc0024-tier1'?'deflate-raw':'none');
  if(compression==='rfc0024-tier1'&&frameCompression==='none')C.strict.reject('READ_INPUT_INVALID');
  if(frameCompression==='none'&&options.tier1===true)C.strict.reject('READ_INPUT_INVALID');
  const deflateLevel=options.deflateLevel??6;
  if(!Number.isInteger(deflateLevel)||deflateLevel<1||deflateLevel>9)C.strict.reject('READ_INPUT_INVALID');
  const minFrameCompressBytes=options.minFrameCompressBytes??128;
  if(!Number.isSafeInteger(minFrameCompressBytes)||minFrameCompressBytes<0)C.strict.reject('READ_INPUT_INVALID');
  const tier1=!uncompressed&&(compression==='rfc0024-tier1'||frameCompression==='deflate-raw'||options.tier1===true);
  const tier0=!uncompressed&&(tier1||compression==='rfc0024-tier0'||options.deflateNonSection===true||options.tier0===true);
  return {tier0,tier1,deflateLevel,minFrameCompressBytes};
}
function buildFrames(ir,options={}) {
  C.need(ir && Array.isArray(ir.nodes));
  const {tier1,deflateLevel,minFrameCompressBytes}=normalizeCompressionOptions(options);
  const catalog = ir.catalog, data = [], nodeMap = [], topics = [];
  const add = (id,kind,records) => { const frame = {section_id:id,kind,records}; data.push(kind==='xref'?Codec.encodeFrame(frame):frame); if(kind!=='xref') for(const n of records) nodeMap.push({node_ref:n.id,section_id:id}); };
  const xrefs = (ordinal,jid) => {
    const rows = ir.expansion_targets.filter(x => jid===null ? x.anchor.kind==='asset' : x.anchor.kind==='judgment' && x.anchor.selection.judgment_id===jid);
    for(let i=0;i<rows.length;i+=1024) add(`xref:${ordinal}:${i/1024}`,'xref',rows.slice(i,i+1024));
  };
  xrefs(0,null);
  catalog.forEach((c,i)=>{ const id='topic:'+c.judgment_id; topics.push({judgment_id:c.judgment_id,section_id:id}); add(id,'topic',ir.nodes.filter(n=>n.owner_judgment_id===c.judgment_id)); xrefs(i+1,c.judgment_id); });
  const volume = ir.nodes.filter(n=>n.owner_judgment_id===null).sort((a,b)=>C.utf8(a.id,b.id));
  for(let i=0;i<volume.length;i+=512) add('volume:'+i/512,'volume',volume.slice(i,i+512));
  C.need(nodeMap.length===ir.nodes.length && new Set(nodeMap.map(n=>n.node_ref)).size===ir.nodes.length);
  const equalValue=(a,b)=>{if(a===b)return true;if(a===null||b===null||typeof a!=='object'||typeof b!=='object')return false;if(Array.isArray(a)!==Array.isArray(b))return false;if(Array.isArray(a)){if(a.length!==b.length)return false;for(let i=0;i<a.length;i++)if(!equalValue(a[i],b[i]))return false;return true;}const ka=Object.keys(a).sort(),kb=Object.keys(b).sort();if(ka.length!==kb.length)return false;for(let i=0;i<ka.length;i++)if(ka[i]!==kb[i]||!equalValue(a[ka[i]],b[ka[i]]))return false;return true;};
  let xrefIdx=0;
  for(const frame of data){
    if(frame.kind!=='xref')continue;
    for(const rec of frame.records){
      const target=xrefIdx<ir.expansion_targets.length?ir.expansion_targets[xrefIdx]:null;
      C.need(target!==null&&equalValue(rec.anchor,target.anchor)&&equalValue(rec.target,target.target)&&equalValue(frame.scope_dictionary[rec.scope_index],target.scope),'XREF_ORDER_INPUT');
      xrefIdx++;
    }
  }
  C.need(xrefIdx===ir.expansion_targets.length,'XREF_ORDER_INPUT');
  const packs=[], sections=[];
  let frameCount=0;
  function append(id, value) {
    const bytes=Buffer.from(encoder.encode(value));
    C.need(bytes.length>=1&&bytes.length<=LIMITS.entry,'READ_CORE_INVALID');
    const ordinal=frameCount++, p=Math.floor(ordinal/8); packs[p]??=[];
    const offset=packs[p].reduce((n,b)=>n+b.length,0);
    const frameDigest=C.sha(bytes);
    let row,storedBytes=bytes;
    if(tier1){
      let frameComp='none';
      if(bytes.length>=minFrameCompressBytes){
        const deflated=deflateRawSync(bytes,{level:deflateLevel});
        if(deflated.length>0&&deflated.length<bytes.length&&bytes.length/deflated.length<=LIMITS.ratio){
          frameComp='deflate-raw';
          storedBytes=deflated;
        }
      }
      row={section_id:id,member:`sections/pack-${p}.kdnab`,compression:frameComp,offset_bytes:offset,stored_length_bytes:storedBytes.length,decoded_length_bytes:bytes.length,pack_ordinal:ordinal,digest:frameDigest};
    }else{
      row={section_id:id,member:`sections/pack-${p}.kdnab`,offset_bytes:offset,length_bytes:bytes.length,pack_ordinal:ordinal,digest:frameDigest};
    }
    packs[p].push(storedBytes); return row;
  }
  for(const frame of data) { const loc=append(frame.section_id,frame); const row={...loc,kind:frame.kind,entry_count:frame.kind==='xref'?frame.records.length:0}; C.shape('Representation06DataSectionRow',row); sections.push(row); }
  const tables=[];
  for(const [table,rows] of Object.entries({sections,topics,node_sections:nodeMap})) {
    const key=C.tableKeys[table]; rows.sort((a,b)=>C.utf8(a[key],b[key])); C.sortedUnique(rows.map(r=>r[key])); rows.forEach(r=>C.shape(C.rowNames[table],r));
    for(let i=0;i<Math.max(1,rows.length);i+=4096) { const part=i/4096, group=rows.slice(i,i+4096), id=`table:${table}:${part}`;
      const loc=append(id,group); const row={...loc,table,part,rows:group.length,first_key:group[0]?.[key]??null,last_key:group.at(-1)?.[key]??null}; C.shape('Representation06TableDirectoryRow',row); tables.push(row);
    }
  }
  return {tables,packs:Object.fromEntries(packs.map((chunks,i)=>['sections/pack-'+i+'.kdnab',Buffer.concat(chunks)]))};
}
module.exports={buildFrames,normalizeCompressionOptions};
