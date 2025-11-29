import Phaser from "phaser";

export class Chicken extends Phaser.Physics.Arcade.Sprite {
  private hp: number;
  constructor(scene: Phaser.Scene, x: number, y: number) {
    super(scene, x, y, "chicken");
    scene.add.existing(this);
    scene.physics.add.existing(this);
    const displaySize = 48;
    this.setDisplaySize(displaySize, displaySize);
    (this.body as Phaser.Physics.Arcade.Body).setSize(
      displaySize,
      displaySize,
      true
    );
    this.setCollideWorldBounds(true);
    this.setImmovable(true);
    this.hp = 3;
  }

  takeDamage(dmg: number) {
    this.hp -= dmg;
    if (this.hp <= 0) {
      this.destroy();
    }
  }

  update() {
    this.setVelocityX(Math.sin(this.y / 20) * 60);
  }
}
