CREATE TABLE "run_configurations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"application_id" uuid NOT NULL,
	"name" varchar(120) NOT NULL,
	"environment_id" uuid NOT NULL,
	"workflow_id" uuid NOT NULL,
	"dataset_id" uuid,
	"browser" varchar(20) NOT NULL,
	"auth_state" text,
	"created_by" varchar(255) NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "run_configurations" ADD CONSTRAINT "run_configurations_project_scope_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."projects"("organization_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "run_configurations_application_updated_idx" ON "run_configurations" USING btree ("application_id","updated_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "run_configurations_application_name_unique" ON "run_configurations" USING btree ("application_id","name");
