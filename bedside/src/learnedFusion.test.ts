import { describe, it, expect } from "vitest";
import { predictFusion, validateFusion } from "./fusion";

const model = validateFusion({features:["face","body","sound"],coefficients:[7,5,6],intercept:-7.5,purpose:"synthetic_bootstrap",clinical_validation:false});
describe("experimental learned fusion", () => {
  it("scores three live modalities through learned parameters", () => {
    const available = {face:true,body:true,sound:true};
    const neutral = predictFusion({face:.1,body:.1,sound:.1},available,model);
    const distress = predictFusion({face:.8,body:.8,sound:.8},available,model);
    expect(neutral.mode).toBe("learned");
    expect(neutral.score).toBeLessThan(2);
    expect(distress.score).toBeGreaterThan(8);
  });
  it("does not treat unavailable inputs as measured zero", () => {
    expect(predictFusion({face:0,body:.8,sound:0},{face:false,body:true,sound:false},model)).toEqual({score:8,mode:"partial"});
    expect(predictFusion({face:0,body:0,sound:0},{face:false,body:false,sound:false},model)).toEqual({score:null,mode:"unavailable"});
  });
  it("rejects invalid or clinical-labelled artifacts", () => {
    expect(validateFusion({features:["face","body","sound"],coefficients:[1,2,3],intercept:0,purpose:"bad",clinical_validation:true})).toBeNull();
    expect(validateFusion(null)).toBeNull();
  });
});
