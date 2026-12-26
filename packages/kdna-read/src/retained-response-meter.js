'use strict';
// Only constructed retained response envelopes use this meter. Caller JSON,
// captured members, Host observations and all original routes keep their guards.
const {fixed}=require('./util.js');
function jsonStringUtf8Bytes(s,checkLimit){
 let rawBytes=0,jsonBytes=2;
 for(let i=0;i<s.length;i++){
  const n=s.charCodeAt(i);
  if(n>=0xd800&&n<=0xdbff){
   const m=s.charCodeAt(++i);
   if(!(m>=0xdc00&&m<=0xdfff))throw Error('INVALID_JSON');
   rawBytes+=4;jsonBytes+=4;
  }else if(n>=0xdc00&&n<=0xdfff){
   throw Error('INVALID_JSON');
  }else if(n<0x80){
   rawBytes+=1;
   if(n===0x22||n===0x5c||n===0x08||n===0x09||n===0x0a||n===0x0c||n===0x0d)jsonBytes+=2;
   else if(n<0x20)jsonBytes+=6;
   else jsonBytes+=1;
  }else if(n<0x800){
   rawBytes+=2;jsonBytes+=2;
  }else{
   rawBytes+=3;jsonBytes+=3;
  }
 }
 if(checkLimit&&rawBytes>1048576)throw Error('INVALID_JSON');
 return jsonBytes;
}
function sizeInternalResponse(input){
 // Exact UTF-8 byte length of RFC 8785 JCS canonical JSON with identical strict
 // guards (depth, cycles, symbols, finite numbers, scalar strings <= 1 MiB,
 // dense arrays <= 10,000, data-only own properties) in a single zero-copy pass.
 const seen=new Set();let bytes=0;
 const charge=cost=>{bytes+=cost;if(!Number.isSafeInteger(bytes))throw Error('INVALID_JSON');};
 function walk(x,depth){
  if(depth>64)throw Error('INVALID_JSON');
  if(x===null||x===true){charge(4);return;}
  if(x===false){charge(5);return;}
  if(typeof x==='number'){if(!Number.isFinite(x))throw Error('INVALID_JSON');charge(JSON.stringify(x).length);return;}
  if(typeof x==='string'){charge(jsonStringUtf8Bytes(x,true));return;}
  if(!x||typeof x!=='object'||seen.has(x)||Object.getOwnPropertySymbols(x).length)throw Error('INVALID_JSON');
  seen.add(x);const array=Array.isArray(x),keys=Object.getOwnPropertyNames(x);
  if(array){
   const len=x.length;
   if(len>10000||keys.length!==len+1)throw Error('INVALID_JSON');
   charge(2);
   for(let i=0;i<len;i++){
    if(keys[i]!==String(i))throw Error('INVALID_JSON');
    const d=Object.getOwnPropertyDescriptor(x,i);
    if(!d||!Object.hasOwn(d,'value'))throw Error('INVALID_JSON');
    if(i)charge(1);
    walk(d.value,depth+1);
   }
  }else{
   charge(2);
   for(let i=0;i<keys.length;i++){
    const key=keys[i],d=Object.getOwnPropertyDescriptor(x,key);
    if(!d||!Object.hasOwn(d,'value'))throw Error('INVALID_JSON');
    charge((i?1:0)+jsonStringUtf8Bytes(key,false)+1);
    walk(d.value,depth+1);
   }
  }
  seen.delete(x);
 }
 walk(input,0);
 return bytes;
}
function measureInternalResponse(envelope,required=null){
  envelope.budget.actual_bytes='0000000000000000';
  envelope.budget.required_bytes=required===null?'0000000000000000':fixed(required);
  const count=sizeInternalResponse(envelope);
  envelope.budget.actual_bytes=fixed(count);
  if(required===null)envelope.budget.required_bytes=fixed(count);
  return count;
}
module.exports={sizeInternalResponse,measureInternalResponse};
