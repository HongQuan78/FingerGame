import Phaser from "phaser";
import * as tf from "@tensorflow/tfjs-core";
import "@tensorflow/tfjs-converter";
import "@tensorflow/tfjs-backend-webgl";
import * as handPoseDetection from "@tensorflow-models/hand-pose-detection";
import { Chicken } from "./chicken";

export default class GameScene extends Phaser.Scene {
  private videoElement: HTMLVideoElement;
  private detector: handPoseDetection.HandDetector | null;
  private rafId: number | null;
  private handVisible: boolean;
  private lastHandLabel: string | null;
  private readonly minScore = 0.3;
  private readonly logEvery = 60;
  private chickenGroup!: Phaser.Physics.Arcade.Group;
  private fingerTarget!: Phaser.Physics.Arcade.Image;
  private smoothedPoint: { x: number; y: number } | null = null;
  private readonly smoothFactor = 0.3;

  constructor() {
    super({ key: "GameScene" });
    this.videoElement = document.createElement("video");
    this.detector = null;
    this.rafId = null;
    this.handVisible = false;
    this.lastHandLabel = null;
  }

  preload(): void {
    this.load.image("background", "assets/background.jpg");
    this.load.image("background", "assets/background.jpg");
    this.add.image(0, 0, "background");
    this.load.image("chicken", "assets/chicken.png");
    this.load.once(Phaser.Loader.Events.COMPLETE, () => {
      if (!this.textures.exists("chicken")) {
        const g = this.add.graphics();
        g.fillStyle(0xff6666, 1);
        g.fillCircle(16, 16, 16);
        g.lineStyle(2, 0x990000, 1);
        g.strokeCircle(16, 16, 16);
        g.generateTexture("chicken", 32, 32);
        g.destroy();
      }
      if (!this.textures.exists("finger-target")) {
        const g = this.add.graphics();
        g.lineStyle(3, 0x00ff88, 1);
        g.strokeCircle(12, 12, 10);
        g.generateTexture("finger-target", 24, 24);
        g.destroy();
      }
    });
  }

  create(): void {
    const bg = this.add.image(0, 0, "background").setOrigin(0);
    bg.displayWidth = this.scale.width;
    bg.displayHeight = this.scale.height;

    this.chickenGroup = this.physics.add.group({
      classType: Chicken,
      runChildUpdate: true,
    });
    this.spawnChickens();

    this.fingerTarget = this.physics.add
      .image(0, 0, "finger-target")
      .setCircle(10)
      .setVisible(false);
    const fingerBody = this.fingerTarget.body as Phaser.Physics.Arcade.Body;
    if (fingerBody) {
      fingerBody.setAllowGravity(false);
      fingerBody.setImmovable(true);
    }

    this.videoElement = document.createElement("video");
    this.videoElement.autoplay = true;
    this.videoElement.playsInline = true;
    this.videoElement.muted = true;
    this.videoElement.width = 640;
    this.videoElement.height = 480;
    this.videoElement.style.display = "none";
    document.body.appendChild(this.videoElement);
    this.videoElement.classList.add("camera-overlay");
    this.startHandTracking().catch((err) =>
      console.error("Hand tracking init failed", err)
    );
  }

  update(): void {}

  private async startHandTracking() {
    await this.initTfBackend();
    await this.createHandDetector();
    await this.initCameraStream();
    this.startProcessingLoop();
  }

  private async initTfBackend() {
    console.log("Init hand tracking: selecting backend...");
    await tf.setBackend("webgl");
    await tf.ready();
    console.log("TF backend ready:", tf.getBackend());
  }

  private async createHandDetector() {
    this.detector = await handPoseDetection.createDetector(
      handPoseDetection.SupportedModels.MediaPipeHands,
      {
        runtime: "tfjs",
        modelType: "full",
        maxHands: 2,
      }
    );
    console.log("Hand detector created");
  }

  private async initCameraStream() {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 640, height: 480 },
    });
    this.videoElement.srcObject = stream;
    await this.videoElement.play();
    console.log("Camera stream started");
  }

  private startProcessingLoop() {
    let frameCount = 0;

    const processFrame = async () => {
      if (!this.detector) return;
      if (
        this.videoElement.readyState < 2 ||
        this.videoElement.videoWidth === 0
      ) {
        this.rafId = requestAnimationFrame(processFrame);
        return;
      }

      const hands = await this.detector.estimateHands(this.videoElement, {
        flipHorizontal: true,
      });
      const best = this.pickBestHand(hands);

      if (frameCount % this.logEvery === 0) {
        console.log(
          `Frame ${frameCount}: hands=${hands.length}, size=${this.videoElement.videoWidth}x${this.videoElement.videoHeight}`
        );
      }

      if (hands.length === 0 && this.handVisible) {
        console.log("Hand lost");
        this.handVisible = false;
        this.lastHandLabel = null;
      }
      if (best) {
        const point = this.getFingerPoint(best.raw);
        if (point) {
          const smoothed = this.smoothFingerPoint(point);
          this.showFingerTarget(smoothed.x, smoothed.y);
          this.checkHit();
        }
        if (!this.handVisible || best.label !== this.lastHandLabel) {
          console.log(`Hand detected: ${best.label}`, best.raw);
          this.handVisible = true;
          this.lastHandLabel = best.label;
        }
      } else if (this.handVisible) {
        console.log("Hand lost");
        this.handVisible = false;
        this.lastHandLabel = null;
        this.fingerTarget.setVisible(false);
      }

      this.rafId = requestAnimationFrame(processFrame);
      frameCount++;
    };

    this.rafId = requestAnimationFrame(processFrame);
  }

  private pickBestHand(hands: handPoseDetection.Hand[]) {
    return hands
      .map((h) => {
        const handedness = (h as any).handedness;
        let label: string | null = null;
        let score = 0;

        if (typeof handedness === "string") {
          label = handedness;
          score =
            typeof h.score === "number"
              ? h.score
              : Array.isArray(h.score)
              ? h.score[0] ?? 0
              : 1;
        } else if (Array.isArray(handedness) && handedness.length > 0) {
          const first = handedness[0] as any;
          label =
            typeof first.label === "string"
              ? first.label
              : typeof first.categoryName === "string"
              ? first.categoryName
              : null;
          score =
            typeof first.score === "number"
              ? first.score
              : Array.isArray(h.score)
              ? h.score[0] ?? 0
              : typeof h.score === "number"
              ? h.score
              : 0;
        } else {
          score =
            typeof h.score === "number"
              ? h.score
              : Array.isArray(h.score)
              ? h.score[0] ?? 0
              : 0;
        }
        return { label: label ?? "Unknown", score, raw: h };
      })
      .filter((h) => h.score >= this.minScore)
      .sort((a, b) => b.score - a.score)[0];
  }

  private getFingerPoint(hand: handPoseDetection.Hand) {
    const tip =
      (hand.keypoints ?? []).find((k) => k.name === "index_finger_tip") ??
      hand.keypoints?.[8];
    if (!tip || typeof tip.x !== "number" || typeof tip.y !== "number") {
      return null;
    }
    const x = Phaser.Math.Clamp(tip.x, 0, this.scale.width);
    const y = Phaser.Math.Clamp(tip.y, 0, this.scale.height);
    return { x, y };
  }

  private smoothFingerPoint(point: { x: number; y: number }) {
    if (!this.smoothedPoint) {
      this.smoothedPoint = { ...point };
      return this.smoothedPoint;
    }
    this.smoothedPoint.x = Phaser.Math.Linear(
      this.smoothedPoint.x,
      point.x,
      this.smoothFactor
    );
    this.smoothedPoint.y = Phaser.Math.Linear(
      this.smoothedPoint.y,
      point.y,
      this.smoothFactor
    );
    return this.smoothedPoint;
  }

  private showFingerTarget(x: number, y: number) {
    this.fingerTarget.setPosition(x, y);
    this.fingerTarget.setVisible(true);
  }

  private checkHit() {
    this.physics.overlap(
      this.fingerTarget,
      this.chickenGroup,
      (_target, chicken) => {
        (chicken as Chicken).takeDamage(1);
      }
    );
  }

  private spawnChickens() {
    const padding = 40;
    const rows = 2;
    const cols = 4;
    const startX = padding;
    const startY = padding;
    const gapX = (this.scale.width - padding * 2) / (cols - 1);
    const gapY = 80;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = startX + c * gapX;
        const y = startY + r * gapY;
        const chicken = new Chicken(this, x, y);
        this.chickenGroup.add(chicken);
      }
    }
  }
}
