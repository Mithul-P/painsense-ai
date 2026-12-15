import { describe, expect, it } from "vitest";
import { describeSenses, LiveLog, type LiveInput } from "../src/live";
import { heardNow, YAMNET_NUM_CLASSES } from "../src/soundScore";

const all = { face: true, body: true, sound: true };
const input = (x: Partial<LiveInput> = {}): LiveInput => ({ cues: {}, available: all, faceLearned: true, soundReady: true, heard: "", ...x });

describe("live analysis", () => {
  it("says in words what each sense notices", () => {
    expect(describeSenses(input())).toEqual({ face: "Relaxed", body: "Calm", sound: "Quiet" });
    expect(describeSenses(input({ heard: "Talking" })).sound).toBe("Talking");
    const pain = describeSenses(input({ cues: { brow_lowering: 0.8, eye_tightening: 0.6, guarding: 0.9, crying: 0.7 }, heard: "Talking" }));
    expect(pain).toEqual({ face: "Brows pulled down, Eyes squeezed", body: "Guarding a body area", sound: "Crying" });
  });

  it("never says calm or quiet about something it cannot see or hear", () => {
    const blind = describeSenses(input({ available: { face: false, body: false, sound: false } }));
    expect(blind).toEqual({ face: "Not in the picture", body: "Shoulders not in the picture", sound: "Not heard" });
    expect(describeSenses(input({ faceLearned: false })).face).toBe("Learning the relaxed face");
    expect(describeSenses(input({ soundReady: false })).sound).toBe("Starting to listen");
  });

  it("lists a change once it has lasted a moment, newest first", () => {
    const log = new LiveLog(700, 4);
    const at = (sound: string, t: number) => log.update({ face: "Relaxed", body: "Calm", sound }, t);
    for (let t = 0; t <= 750; t += 250) at("Quiet", t);
    expect(log.entries).toHaveLength(3);
    at("Crying", 1000);
    at("Quiet", 1250); // too short to list
    expect(log.entries[0].text).not.toBe("Crying");
    for (let t = 1500; t <= 2500; t += 250) at("Crying", t);
    expect(log.entries[0]).toMatchObject({ sense: "sound", text: "Crying" });
    expect(log.entries).toHaveLength(4);
  });

  it("names ordinary sounds", () => {
    const frame = new Float32Array(YAMNET_NUM_CLASSES);
    expect(heardNow(frame)).toBe("");
    frame[0] = 0.9;
    expect(heardNow(frame)).toBe("Talking");
    frame[13] = 0.95;
    expect(heardNow(frame)).toBe("Laughing");
  });
});
