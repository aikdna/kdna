'use strict';
const {types,inspect}=require('node:util');
const C=require('./section-common.js');
const {LIMITS}=require('./section-container.js');
const typed=Object.getPrototypeOf(Uint8Array.prototype);
const getters=Object.fromEntries(['length','byteLength','byteOffset','buffer'].map(key=>[key,Object.getOwnPropertyDescriptor(typed,key).get]));
const resizable=Object.getOwnPropertyDescriptor(ArrayBuffer.prototype,'resizable')?.get;
const inspectOpts={maxArrayLength:0,breakLength:Infinity,compact:true,getters:false,showHidden:false,customInspect:false,depth:0};
const cleanParts=probe=>{try{const p=inspect(probe,inspectOpts).split('4097');return p.length===3?p:null;}catch{return null;}};
const u8CleanParts=cleanParts(new Uint8Array(4097));
const bufCleanParts=cleanParts(Buffer.alloc(4097));
function hasOnlyIndexEnumerableKeys(value,prototype,length){
 const parts=length>4096?(prototype===Buffer.prototype?bufCleanParts:u8CleanParts):null;
 if(parts&&inspect(value,inspectOpts)===parts[0]+length+parts[1]+length+parts[2])return true;
 return Object.keys(value).length===length;
}
function ownBytes(value){
 C.need(!types.isProxy(value)&&types.isUint8Array(value),'READ_INPUT_INVALID');
 const prototype=Object.getPrototypeOf(value);
 C.need(prototype===Uint8Array.prototype||prototype===Buffer.prototype,'READ_INPUT_INVALID');
 const length=getters.length.call(value),byteLength=getters.byteLength.call(value);
 const offset=getters.byteOffset.call(value),buffer=getters.buffer.call(value);
 C.need(Number.isSafeInteger(length)&&length===byteLength&&length<=LIMITS.container,'READ_INPUT_INVALID');
 C.need(!types.isSharedArrayBuffer(buffer)&&(!resizable||!resizable.call(buffer)),'READ_INPUT_INVALID');
 // Intrinsic construction confirms non-detached backing store without reading caller hooks.
 try{new Uint8Array(buffer,offset,0);}catch{C.need(false,'READ_INPUT_INVALID');}
 C.need(Object.getOwnPropertySymbols(value).length===0,'READ_INPUT_INVALID');
 // Integer-indexed exotic Uint8Array elements are intrinsically dense enumerable data.
 // Source03 excludes non-enumerable own string decorations from byte meaning.
 // Enumerable extra names remain invalid; no caller property value/getter is read.
 // Per ES §10.4.5.6 [[OwnPropertyKeys]], indices 0..length-1 are non-configurable
 // enumerable own keys in order, so any extra enumerable own string key strictly increases Object.keys(value).length.
 C.need(hasOnlyIndexEnumerableKeys(value,prototype,length),'READ_INPUT_INVALID');
 const owned=Buffer.alloc(length);
 Uint8Array.prototype.set.call(owned,value);
 return owned;
}
module.exports={ownBytes};
