import Phaser from "phaser";
import GameScene from "./gameScene";

const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  width: 640,
  height: 480,
  parent: "game-container",
  backgroundColor: "#1d3557",
  scene: [GameScene],
  physics: {
    default: "arcade",
    arcade: {
      debug: true,
    },
  },
};

new Phaser.Game(config);
