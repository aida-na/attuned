// Reads facial expression from the webcam using MediaPipe Face Landmarker.
// It returns "blendshapes": 52 scores from 0 to 1 describing facial muscle movement
// (mouth corners up, brows down, jaw open...). That's all it knows. It sees muscles, not feelings.

import { FaceLandmarker, FilesetResolver } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";

const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const MODEL = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

const options = (delegate) => ({
  baseOptions: { modelAssetPath: MODEL, delegate },
  runningMode: "VIDEO",
  numFaces: 1,
  outputFaceBlendshapes: true,
});

const avg = (a = 0, b = 0) => (a + b) / 2;

export async function createFaceReader(video) {
  const fileset = await FilesetResolver.forVisionTasks(WASM);
  let landmarker;
  try {
    landmarker = await FaceLandmarker.createFromOptions(fileset, options("GPU"));
  } catch {
    landmarker = await FaceLandmarker.createFromOptions(fileset, options("CPU"));
  }

  const out = { present: false, smile: 0, frown: 0, browDown: 0, browUp: 0, browOuterUp: 0, eyesWide: 0, jawOpen: 0,
    squint: 0, eyeSquint: 0, sneer: 0, press: 0, chinRaise: 0 };
  let lastVideoTime = -1;
  let lastTs = 0;

  return {
    read() {
      if (video.readyState < 2 || video.currentTime === lastVideoTime) return out;
      lastVideoTime = video.currentTime;
      const ts = Math.max(performance.now(), lastTs + 1); // must strictly increase
      lastTs = ts;

      const result = landmarker.detectForVideo(video, ts);
      const cats = result.faceBlendshapes?.[0]?.categories;
      if (!cats) { out.present = false; return out; }

      const s = {};
      for (const c of cats) s[c.categoryName] = c.score;

      out.present = true;
      out.smile = avg(s.mouthSmileLeft, s.mouthSmileRight);
      out.frown = avg(s.mouthFrownLeft, s.mouthFrownRight);
      out.browDown = avg(s.browDownLeft, s.browDownRight);
      out.browUp = s.browInnerUp ?? 0;
      out.eyesWide = avg(s.eyeWideLeft, s.eyeWideRight);
      out.jawOpen = s.jawOpen ?? 0;
      out.squint = avg(s.cheekSquintLeft, s.cheekSquintRight);
      out.browOuterUp = avg(s.browOuterUpLeft, s.browOuterUpRight); // surprise lifts the whole brow
      out.eyeSquint = avg(s.eyeSquintLeft, s.eyeSquintRight);       // anger narrows the eyes
      out.sneer = avg(s.noseSneerLeft, s.noseSneerRight);           // anger wrinkles the nose
      out.press = avg(s.mouthPressLeft, s.mouthPressRight);         // anger presses the lips together
      out.chinRaise = s.mouthShrugLower ?? 0;                        // sadness pushes the lower lip and chin up
      return out;
    },
  };
}
