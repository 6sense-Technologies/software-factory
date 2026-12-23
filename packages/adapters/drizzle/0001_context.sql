CREATE SEQUENCE IF NOT EXISTS "run_events_position_seq";--> statement-breakpoint
ALTER TABLE "run_events" ADD COLUMN "position" bigint DEFAULT nextval('run_events_position_seq') NOT NULL;--> statement-breakpoint
ALTER TABLE "run_events" ADD COLUMN "stage" text;--> statement-breakpoint
ALTER TABLE "run_events" ADD COLUMN "event_type" text;--> statement-breakpoint
ALTER SEQUENCE "run_events_position_seq" OWNED BY "run_events"."position";--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN "spec_version" integer;--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN "spec_sha256" text;--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN "external_event_id" text;--> statement-breakpoint
CREATE TABLE "context_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"stage" text NOT NULL,
	"attempt" integer NOT NULL,
	"input_artifact_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"spec_version" integer,
	"spec_sha256" text,
	"repository_commit" text,
	"knowledge_version" text,
	"prompt_version" text NOT NULL,
	"model" text,
	"model_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_knowledge" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_key" text NOT NULL,
	"slug" text NOT NULL,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_knowledge_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"knowledge_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"title" text NOT NULL,
	"content" text NOT NULL,
	"content_sha256" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_knowledge_content_len" CHECK (char_length("content") between 1 and 20000)
);
--> statement-breakpoint
ALTER TABLE "context_snapshots" ADD CONSTRAINT "context_snapshots_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "context_snapshots" ADD CONSTRAINT "context_snapshots_issue_id_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_knowledge_versions" ADD CONSTRAINT "project_knowledge_versions_knowledge_id_project_knowledge_id_fk" FOREIGN KEY ("knowledge_id") REFERENCES "public"."project_knowledge"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "context_snapshots_run_stage_attempt_unique" ON "context_snapshots" USING btree ("run_id","stage","attempt");--> statement-breakpoint
CREATE INDEX "context_snapshots_issue_id_idx" ON "context_snapshots" USING btree ("issue_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_knowledge_project_slug_unique" ON "project_knowledge" USING btree ("project_key","slug");--> statement-breakpoint
CREATE UNIQUE INDEX "project_knowledge_versions_knowledge_version_unique" ON "project_knowledge_versions" USING btree ("knowledge_id","version");
