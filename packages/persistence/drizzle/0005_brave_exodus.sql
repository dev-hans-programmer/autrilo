CREATE TABLE "recorder_session_states" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"application_id" uuid NOT NULL,
	"status" varchar(32) NOT NULL,
	"step_revision" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "recorder_session_states" ADD CONSTRAINT "recorder_states_application_scope_fk" FOREIGN KEY ("organization_id","project_id","application_id") REFERENCES "public"."applications"("organization_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "recorder_states_scope_updated_idx" ON "recorder_session_states" USING btree ("organization_id","project_id","application_id","updated_at");--> statement-breakpoint
CREATE INDEX "recorder_states_expiry_idx" ON "recorder_session_states" USING btree ("expires_at");