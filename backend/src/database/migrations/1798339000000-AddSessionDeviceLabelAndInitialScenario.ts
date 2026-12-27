import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSessionDeviceLabelAndInitialScenario1798339000000
  implements MigrationInterface
{
  name = 'AddSessionDeviceLabelAndInitialScenario1798339000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "sessions" ADD "device_label" character varying(120)`,
    );
    await queryRunner.query(
      `ALTER TABLE "game_states" ADD "initial_scenario" text`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "game_states" DROP COLUMN "initial_scenario"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sessions" DROP COLUMN "device_label"`,
    );
  }
}
