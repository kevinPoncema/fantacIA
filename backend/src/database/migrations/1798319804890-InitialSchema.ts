import { MigrationInterface, QueryRunner } from "typeorm";

export class InitialSchema1798319804890 implements MigrationInterface {
    name = 'InitialSchema1798319804890'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "users" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "username" character varying(50) NOT NULL, "email" character varying(254) NOT NULL, "password_hash" text NOT NULL, "avatar_url" text, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_fe0bb3f6520ee0469504521e710" UNIQUE ("username"), CONSTRAINT "UQ_97672ac88f789774dd47f7c8be3" UNIQUE ("email"), CONSTRAINT "PK_a3ffb1c0c8416b9fc6f907b7433" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "sessions" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "user_id" uuid NOT NULL, "token_hash" text NOT NULL, "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "revoked_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_abaa9e068cdd390bc5210f79884" UNIQUE ("token_hash"), CONSTRAINT "PK_3238ef96f18b355b671619111bc" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_sessions_user_revoked_expires" ON "sessions" ("user_id", "revoked_at", "expires_at") `);
        await queryRunner.query(`CREATE TABLE "tags" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "name" character varying(50) NOT NULL, "slug" character varying(60) NOT NULL, CONSTRAINT "UQ_b3aa10c29ea4e61a830362bd25a" UNIQUE ("slug"), CONSTRAINT "PK_e7dc17249a1148a1970748eda99" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "personas" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "user_id" uuid NOT NULL, "name" character varying(80) NOT NULL, "pronouns" character varying(40), "description" text, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_714aa5d028f8f3e6645e971cecd" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "characters" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "creator_id" uuid NOT NULL, "name" character varying(80) NOT NULL, "introduction" text NOT NULL, "personality" text NOT NULL, "welcome_message" text NOT NULL, "suggested_mode" character varying(32) NOT NULL DEFAULT 'standard_chat', "visibility" character varying(16) NOT NULL DEFAULT 'private', "allow_derivatives" boolean NOT NULL DEFAULT false, "status" character varying(16) NOT NULL DEFAULT 'active', "avatar_source" character varying(24) NOT NULL DEFAULT 'external_url', "avatar_reference" text NOT NULL, "image_generation_meta" jsonb, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_characters_avatar_source" CHECK ("avatar_source" IN ('external_url', 's3_storage', 'ai_generated')), CONSTRAINT "chk_characters_status" CHECK ("status" IN ('active', 'archived')), CONSTRAINT "chk_characters_visibility" CHECK ("visibility" IN ('public', 'private')), CONSTRAINT "chk_characters_suggested_mode" CHECK ("suggested_mode" IN ('standard_chat', 'roleplay_game')), CONSTRAINT "PK_9d731e05758f26b9315dac5e378" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_characters_creator_status" ON "characters" ("creator_id", "status") `);
        await queryRunner.query(`CREATE INDEX "idx_characters_status_visibility_created" ON "characters" ("status", "visibility", "created_at") `);
        await queryRunner.query(`CREATE TABLE "chats" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "user_id" uuid NOT NULL, "persona_id" uuid, "persona_snapshot" text, "title" character varying(160), "mode" character varying(32) NOT NULL, "active_provider" character varying(32) NOT NULL, "active_model_key" character varying(80) NOT NULL, "max_output_tokens" integer NOT NULL DEFAULT '600', "dice_bias_mode" character varying(16) NOT NULL DEFAULT 'fair', "last_activity_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_chats_dice_bias_mode" CHECK ("dice_bias_mode" IN ('fair', 'favorable', 'epic')), CONSTRAINT "chk_chats_max_output_tokens" CHECK ("max_output_tokens" > 0), CONSTRAINT "chk_chats_active_provider" CHECK ("active_provider" IN ('openrouter', 'ollama')), CONSTRAINT "chk_chats_mode" CHECK ("mode" IN ('standard_chat', 'roleplay_game')), CONSTRAINT "PK_0117647b3c4a4e5ff198aeb6206" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_chats_user_last_activity" ON "chats" ("user_id", "last_activity_at" DESC) `);
        await queryRunner.query(`CREATE TABLE "chat_characters" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "chat_id" uuid NOT NULL, "character_id" uuid NOT NULL, "role_in_chat" character varying(24) NOT NULL DEFAULT 'primary', "is_active_in_scene" boolean NOT NULL DEFAULT true, "local_notes" text, CONSTRAINT "uq_chat_characters_chat_character" UNIQUE ("chat_id", "character_id"), CONSTRAINT "chk_chat_characters_role_in_chat" CHECK ("role_in_chat" IN ('game_master', 'primary', 'companion')), CONSTRAINT "PK_10abd2ea9977331e77966a6b16a" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "messages" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "chat_id" uuid NOT NULL, "chat_character_id" uuid, "sequence" integer NOT NULL, "sender_role" character varying(16) NOT NULL, "content" text NOT NULL, "status" character varying(16) NOT NULL DEFAULT 'valid', "provider_model_id" character varying(160), "prompt_tokens" integer, "completion_tokens" integer, "estimated_cost_usd" numeric(12,8), "rpg_event" jsonb, "is_summarized" boolean NOT NULL DEFAULT false, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_messages_chat_sequence" UNIQUE ("chat_id", "sequence"), CONSTRAINT "chk_messages_estimated_cost_usd" CHECK ("estimated_cost_usd" IS NULL OR "estimated_cost_usd" >= 0), CONSTRAINT "chk_messages_completion_tokens" CHECK ("completion_tokens" IS NULL OR "completion_tokens" >= 0), CONSTRAINT "chk_messages_prompt_tokens" CHECK ("prompt_tokens" IS NULL OR "prompt_tokens" >= 0), CONSTRAINT "chk_messages_status" CHECK ("status" IN ('valid', 'invalidated', 'failed', 'incomplete')), CONSTRAINT "chk_messages_sender_role" CHECK ("sender_role" IN ('user', 'assistant', 'system')), CONSTRAINT "chk_messages_sequence" CHECK ("sequence" > 0), CONSTRAINT "PK_18325f38ae6de43878487eff986" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_messages_chat_status_summarized_sequence" ON "messages" ("chat_id", "status", "is_summarized", "sequence") `);
        await queryRunner.query(`CREATE INDEX "idx_messages_chat_status_sequence" ON "messages" ("chat_id", "status", "sequence") `);
        await queryRunner.query(`CREATE TABLE "memory_summaries" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "chat_id" uuid NOT NULL, "summary_text" text NOT NULL, "start_sequence" integer NOT NULL, "end_sequence" integer NOT NULL, "token_count" integer NOT NULL DEFAULT '0', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_memory_summaries_token_count" CHECK ("token_count" >= 0), CONSTRAINT "chk_memory_summaries_sequence_range" CHECK ("end_sequence" >= "start_sequence"), CONSTRAINT "chk_memory_summaries_start_sequence" CHECK ("start_sequence" > 0), CONSTRAINT "PK_29eab52faba223578f3f07dce99" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_memory_summaries_chat_end_sequence" ON "memory_summaries" ("chat_id", "end_sequence") `);
        await queryRunner.query(`CREATE TABLE "lorebook_entries" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "character_id" uuid, "title" character varying(120) NOT NULL, "content" text NOT NULL, "keywords" text array NOT NULL DEFAULT '{}', "priority" integer NOT NULL DEFAULT '10', "is_enabled" boolean NOT NULL DEFAULT true, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_b491b3301afdd13d01a92de8b89" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_lorebook_entries_character_enabled_priority" ON "lorebook_entries" ("character_id", "is_enabled", "priority") `);
        await queryRunner.query(`CREATE TABLE "character_tags" ("character_id" uuid NOT NULL, "tag_id" uuid NOT NULL, CONSTRAINT "PK_f0797d3e75d17c2e497794ed163" PRIMARY KEY ("character_id", "tag_id"))`);
        await queryRunner.query(`CREATE TABLE "ai_credentials" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "user_id" uuid NOT NULL, "provider" character varying(32) NOT NULL, "encrypted_api_key" text, "key_mask" character varying(32), "preferred_model_key" character varying(80), "is_active" boolean NOT NULL DEFAULT true, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_ai_credentials_user_provider" UNIQUE ("user_id", "provider"), CONSTRAINT "chk_ai_credentials_provider" CHECK ("provider" IN ('openrouter', 'ollama')), CONSTRAINT "PK_6f51574e76d585a7f695d6493b7" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "game_states" ("chat_id" uuid NOT NULL, "location" character varying(160), "current_objective" text, "attributes" jsonb NOT NULL DEFAULT '[]'::jsonb, "inventory" jsonb NOT NULL DEFAULT '[]'::jsonb, "npc_notes" jsonb NOT NULL DEFAULT '[]'::jsonb, "active_statuses" jsonb NOT NULL DEFAULT '[]'::jsonb, "previous_turn_snapshot" jsonb, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_5588f9618c4efe454fbbfba6053" PRIMARY KEY ("chat_id"))`);
        await queryRunner.query(`ALTER TABLE "sessions" ADD CONSTRAINT "FK_085d540d9f418cfbdc7bd55bb19" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "personas" ADD CONSTRAINT "FK_a5eea6c1723ca1e765836fb97b7" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "characters" ADD CONSTRAINT "FK_6ab035a9af823eabc18fa81795b" FOREIGN KEY ("creator_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "chats" ADD CONSTRAINT "FK_b6c92d818d42e3e298e84d94414" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "chats" ADD CONSTRAINT "FK_afd2ebc54de0a8162722d317fc2" FOREIGN KEY ("persona_id") REFERENCES "personas"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "chat_characters" ADD CONSTRAINT "FK_ac866b98932bc0e81388f170fd8" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "chat_characters" ADD CONSTRAINT "FK_a7f3c1148186db463170b199fbc" FOREIGN KEY ("character_id") REFERENCES "characters"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "messages" ADD CONSTRAINT "FK_7540635fef1922f0b156b9ef74f" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "messages" ADD CONSTRAINT "FK_52a37802e71c456119892de4526" FOREIGN KEY ("chat_character_id") REFERENCES "chat_characters"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "memory_summaries" ADD CONSTRAINT "FK_c2acff6790eb848c9c202d9eda8" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "lorebook_entries" ADD CONSTRAINT "FK_31627dee535d1ad5095d6be9ab5" FOREIGN KEY ("character_id") REFERENCES "characters"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "character_tags" ADD CONSTRAINT "FK_a9833b62ee5423be59ec20b0372" FOREIGN KEY ("character_id") REFERENCES "characters"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "character_tags" ADD CONSTRAINT "FK_4c4d694146a19c30dd81c458730" FOREIGN KEY ("tag_id") REFERENCES "tags"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "ai_credentials" ADD CONSTRAINT "FK_2202dcf9f3ef8052d59cce4f7a7" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "game_states" ADD CONSTRAINT "FK_5588f9618c4efe454fbbfba6053" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "game_states" DROP CONSTRAINT "FK_5588f9618c4efe454fbbfba6053"`);
        await queryRunner.query(`ALTER TABLE "ai_credentials" DROP CONSTRAINT "FK_2202dcf9f3ef8052d59cce4f7a7"`);
        await queryRunner.query(`ALTER TABLE "character_tags" DROP CONSTRAINT "FK_4c4d694146a19c30dd81c458730"`);
        await queryRunner.query(`ALTER TABLE "character_tags" DROP CONSTRAINT "FK_a9833b62ee5423be59ec20b0372"`);
        await queryRunner.query(`ALTER TABLE "lorebook_entries" DROP CONSTRAINT "FK_31627dee535d1ad5095d6be9ab5"`);
        await queryRunner.query(`ALTER TABLE "memory_summaries" DROP CONSTRAINT "FK_c2acff6790eb848c9c202d9eda8"`);
        await queryRunner.query(`ALTER TABLE "messages" DROP CONSTRAINT "FK_52a37802e71c456119892de4526"`);
        await queryRunner.query(`ALTER TABLE "messages" DROP CONSTRAINT "FK_7540635fef1922f0b156b9ef74f"`);
        await queryRunner.query(`ALTER TABLE "chat_characters" DROP CONSTRAINT "FK_a7f3c1148186db463170b199fbc"`);
        await queryRunner.query(`ALTER TABLE "chat_characters" DROP CONSTRAINT "FK_ac866b98932bc0e81388f170fd8"`);
        await queryRunner.query(`ALTER TABLE "chats" DROP CONSTRAINT "FK_afd2ebc54de0a8162722d317fc2"`);
        await queryRunner.query(`ALTER TABLE "chats" DROP CONSTRAINT "FK_b6c92d818d42e3e298e84d94414"`);
        await queryRunner.query(`ALTER TABLE "characters" DROP CONSTRAINT "FK_6ab035a9af823eabc18fa81795b"`);
        await queryRunner.query(`ALTER TABLE "personas" DROP CONSTRAINT "FK_a5eea6c1723ca1e765836fb97b7"`);
        await queryRunner.query(`ALTER TABLE "sessions" DROP CONSTRAINT "FK_085d540d9f418cfbdc7bd55bb19"`);
        await queryRunner.query(`DROP TABLE "game_states"`);
        await queryRunner.query(`DROP TABLE "ai_credentials"`);
        await queryRunner.query(`DROP TABLE "character_tags"`);
        await queryRunner.query(`DROP INDEX "public"."idx_lorebook_entries_character_enabled_priority"`);
        await queryRunner.query(`DROP TABLE "lorebook_entries"`);
        await queryRunner.query(`DROP INDEX "public"."idx_memory_summaries_chat_end_sequence"`);
        await queryRunner.query(`DROP TABLE "memory_summaries"`);
        await queryRunner.query(`DROP INDEX "public"."idx_messages_chat_status_sequence"`);
        await queryRunner.query(`DROP INDEX "public"."idx_messages_chat_status_summarized_sequence"`);
        await queryRunner.query(`DROP TABLE "messages"`);
        await queryRunner.query(`DROP TABLE "chat_characters"`);
        await queryRunner.query(`DROP INDEX "public"."idx_chats_user_last_activity"`);
        await queryRunner.query(`DROP TABLE "chats"`);
        await queryRunner.query(`DROP INDEX "public"."idx_characters_status_visibility_created"`);
        await queryRunner.query(`DROP INDEX "public"."idx_characters_creator_status"`);
        await queryRunner.query(`DROP TABLE "characters"`);
        await queryRunner.query(`DROP TABLE "personas"`);
        await queryRunner.query(`DROP TABLE "tags"`);
        await queryRunner.query(`DROP INDEX "public"."idx_sessions_user_revoked_expires"`);
        await queryRunner.query(`DROP TABLE "sessions"`);
        await queryRunner.query(`DROP TABLE "users"`);
    }

}
