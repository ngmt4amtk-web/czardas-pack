import {placement} from './score.mjs';
export const POSITION_NAMES=['','1st','2nd','3rd','4th','5th','6th','7th','8th'];
const marks=new WeakMap();
export function prepareMarks(measures){
 let previous=null;
 for(const m of measures)for(const n of m.events){
  if(n.rest)continue;
  const mark={position:n.finger===0?'開放':POSITION_NAMES[n.position],shiftTo:null,shiftFrom:null,tilt:''};
  if(n.finger!==0){
   if(previous && previous.position!==n.position){mark.shiftTo=n.position;mark.shiftFrom=previous.position;}
   previous=n;
   const a=placement(n).short?.at(-1);if(a==='↑'||a==='↓')mark.tilt=a;
  }
  marks.set(n,mark);
 }
}
export const markFor=n=>marks.get(n);
