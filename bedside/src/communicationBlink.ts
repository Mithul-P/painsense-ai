/** Small supervised duration classifier on MediaPipe eye closure events.
 * Only for explicit communication, never pain inference. */
export function fitBlinkThreshold(normal:number[], deliberate:number[]):number|null {
  if(normal.length<4||deliberate.length<4||[...normal,...deliberate].some(n=>!Number.isFinite(n)||n<30||n>2000))return null;
  const a=normal.slice(0,-1), b=deliberate.slice(0,-1);
  const low=Math.max(200,Math.max(...a)+40);
  const high=Math.min(600,Math.min(...b)-40);
  if(low>high)return null;
  const threshold=Math.round((low+high)/2);
  return normal[normal.length-1]<threshold && deliberate[deliberate.length-1]>=threshold ? threshold:null;
}

export class EyeGesture {
  private start:number|null=null;
  private last:number|null=null;
  private armed=false;
  reset(){this.start=null;this.last=null;this.armed=false;}
  feed(left:number,right:number,now:number):number|null {
    if(this.last!==null && (now-this.last>180 || now<=this.last))this.reset();
    this.last=now;
    const open=left<.35&&right<.35, closed=left>=.5&&right>=.5;
    if(open){
      const duration=this.start===null?null:now-this.start;
      this.start=null;this.armed=true;
      return duration!==null&&duration>=30&&duration<=2000?duration:null;
    }
    if(closed&&this.armed&&this.start===null)this.start=now;
    return null;
  }
}

export class DeliberatePair {
  private first:number|null=null;
  constructor(public threshold=250){}
  reset(){this.first=null;}
  feed(duration:number,now:number):boolean {
    if(duration<this.threshold||duration>1500)return false;
    if(this.first!==null&&now-this.first>=250&&now-this.first<=3500){this.reset();return true;}
    this.first=now;return false;
  }
}
