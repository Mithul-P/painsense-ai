import { describe,it,expect } from "vitest";
import { ObservationWindow, type Observation } from "./assessment";

const base: Observation = {at:0,score:1,signals:{face:.1,body:.1,sound:.1},available:{face:true,body:true,sound:true},cues:{}};
function assess(make:(i:number)=>Observation){
  const w=new ObservationWindow();
  let result=null;
  for(let i=0;i<=40;i++){
    result=w.add({...make(i),at:i*250});
    if(i<40)expect(result).toBeNull();
  }
  return result!;
}
describe("10-second care observations",()=>{
  it("requires a complete window",()=>{expect(assess(()=>base).status).toBe("low")});
  it("recognizes fluctuating, repeated facial signs without requiring ten seconds above six",()=>{
    const r=assess(i=>i%2===0?{...base,score:4,signals:{face:.64,body:.1,sound:.1},cues:{brow_lowering:.85}}:base);
    expect(r.status).toBe("review"); expect(r.reasons).toContain("brow_lowering"); expect(r.score).toBeLessThan(6);
  });
  it("does not treat one isolated high frame as a care review",()=>{
    expect(assess(i=>i===10?{...base,score:10,signals:{face:1,body:1,sound:1},cues:{brow_lowering:1,groaning:1}}:base).status).toBe("low");
  });
  it("keeps isolated restlessness at watch instead of an audible alarm",()=>{
    expect(assess(()=>({...base,score:7,signals:{face:.1,body:.85,sound:.1},cues:{restlessness:.85}})).status).toBe("watch");
  });
  it("shows elevated but unsupported scores as watch, not a new care request",()=>{
    expect(assess(()=>({...base,score:4.5})).status).toBe("watch");
  });
  it("shows a rising trend across completed observations without generating a review",()=>{
    const w=new ObservationWindow();
    let result;
    for(let window=0;window<14;window++){
      for(let i=0;i<=40;i++){
        result=w.add({...base,score:1.5+window*.15,at:window*10250+i*250});
      }
    }
    expect(result?.status).toBe("watch");
  });
  it("reports missing observations as uncertain rather than low",()=>{
    expect(assess(()=>({...base,available:{face:false,body:false,sound:false}})).status).toBe("uncertain");
    const w=new ObservationWindow(); w.add(base);
    expect(w.add({...base,at:10000})?.status).toBe("uncertain");
  });
  it("can request review for sustained vocal cues despite an unavailable camera",()=>{
    const r=assess(()=>({...base,score:7,signals:{face:0,body:0,sound:.85},available:{face:false,body:false,sound:true},cues:{groaning:.8}}));
    expect(r.status).toBe("review"); expect(r.available.face).toBe(false);
  });
});
