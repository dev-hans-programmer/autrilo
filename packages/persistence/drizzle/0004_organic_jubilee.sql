CREATE TABLE "run_artifacts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"attempt_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"step_id" varchar(80),
	"name" varchar(120) NOT NULL,
	"kind" varchar(80) NOT NULL,
	"content_type" varchar(255) NOT NULL,
	"storage_key" varchar(1000) NOT NULL,
	"byte_size" integer NOT NULL,
	"checksum" varchar(64) NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "run_attempts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"case_index" integer NOT NULL,
	"dataset_row_index" integer,
	"attempt_number" integer NOT NULL,
	"status" varchar(32) NOT NULL,
	"worker_id" varchar(255) NOT NULL,
	"outputs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error_code" varchar(120),
	"error_message" varchar(2000),
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "run_attempts_scope_id_unique" UNIQUE("organization_id","project_id","run_id","id")
);
--> statement-breakpoint
CREATE TABLE "run_step_results" (
	"id" uuid PRIMARY KEY NOT NULL,
	"attempt_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"step_id" varchar(80) NOT NULL,
	"step_index" integer NOT NULL,
	"step_type" varchar(80) NOT NULL,
	"status" varchar(32) NOT NULL,
	"output" varchar(10000),
	"error_code" varchar(120),
	"error_message" varchar(2000),
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone NOT NULL,
	"duration_ms" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "run_artifacts" ADD CONSTRAINT "run_artifacts_attempt_scope_fk" FOREIGN KEY ("organization_id","project_id","run_id","attempt_id") REFERENCES "public"."run_attempts"("organization_id","project_id","run_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_attempts" ADD CONSTRAINT "run_attempts_run_scope_fk" FOREIGN KEY ("organization_id","project_id","run_id") REFERENCES "public"."runs"("organization_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_step_results" ADD CONSTRAINT "run_step_results_attempt_scope_fk" FOREIGN KEY ("organization_id","project_id","run_id","attempt_id") REFERENCES "public"."run_attempts"("organization_id","project_id","run_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "run_artifacts_storage_key_unique" ON "run_artifacts" USING btree ("storage_key");--> statement-breakpoint
CREATE INDEX "run_artifacts_run_attempt_idx" ON "run_artifacts" USING btree ("run_id","attempt_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "run_attempts_case_number_unique" ON "run_attempts" USING btree ("run_id","case_index","attempt_number");--> statement-breakpoint
CREATE INDEX "run_attempts_run_case_idx" ON "run_attempts" USING btree ("run_id","case_index","attempt_number");--> statement-breakpoint
CREATE UNIQUE INDEX "run_step_results_attempt_index_unique" ON "run_step_results" USING btree ("attempt_id","step_index");--> statement-breakpoint
CREATE INDEX "run_step_results_run_attempt_idx" ON "run_step_results" USING btree ("run_id","attempt_id","step_index");