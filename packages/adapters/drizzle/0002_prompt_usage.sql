CREATE TABLE "prompt_usages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"stage" text NOT NULL,
	"prompt" text NOT NULL,
	"call_index" integer NOT NULL,
	"model" text NOT NULL,
	"estimated_input_tokens" integer NOT NULL,
	"estimated_output_tokens" integer NOT NULL,
	"actual_input_tokens" integer NOT NULL,
	"actual_output_tokens" integer NOT NULL,
	"cost_usd" numeric(12, 6) DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "prompt_usages" ADD CONSTRAINT "prompt_usages_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "prompt_usages_run_id_idx" ON "prompt_usages" USING btree ("run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "prompt_usages_run_call_unique" ON "prompt_usages" USING btree ("run_id","call_index");
