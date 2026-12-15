import {describe,it,expect} from "vitest";
import {fitBlinkThreshold,EyeGesture,DeliberatePair} from "./communicationBlink";
describe("SilentVoice deliberate selection",()=>{
  it("fits on labelled calibration samples and checks reserved examples",()=>{
    const threshold=fitBlinkThreshold([85,110,125,100],[400,480,520,450]);
    expect(threshold).not.toBeNull();
    expect(threshold!).toBeGreaterThan(200);
    expect(threshold!).toBeLessThan(400);
    expect(fitBlinkThreshold([200,350,400,400],[300,400,450,500])).toBeNull();
    expect(fitBlinkThreshold([80,100,120,450],[420,460,500,480])).toBeNull();
  });
  it("requires two deliberate closures, not ordinary blinks",()=>{
    const g=new DeliberatePair();
    expect(g.feed(100,200)).toBe(false);
    expect(g.feed(400,600)).toBe(false);
    expect(g.feed(400,1400)).toBe(true);
    expect(g.feed(400,1800)).toBe(false);
    g.reset();expect(g.feed(400,2500)).toBe(false);
  });
  it("rejects closures across tracking gaps and requires initial open eyes",()=>{
    const g=new EyeGesture();
    expect(g.feed(.9,.9,10)).toBeNull();
    expect(g.feed(0,0,40)).toBeNull();
    g.feed(.9,.9,70);
    expect(g.feed(0,0,600)).toBeNull();
    g.feed(.9,.9,630);g.feed(.9,.9,750);g.feed(.9,.9,870);
    expect(g.feed(0,0,900)).toBe(270);
  });
});
