CREATE TABLE "workflow_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"application_id" uuid NOT NULL,
	"workflow_id" uuid NOT NULL,
	"application_version" integer NOT NULL,
	"version" integer NOT NULL,
	"source_revision" integer NOT NULL,
	"definition" jsonb NOT NULL,
	"published_by" varchar(255) NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workflows" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"application_id" uuid NOT NULL,
	"slug" varchar(80) NOT NULL,
	"name" varchar(200) NOT NULL,
	"draft_revision" integer DEFAULT 1 NOT NULL,
	"draft_definition" jsonb NOT NULL,
	"current_version" integer,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "workflows_scope_id_unique" UNIQUE("organization_id","project_id","application_id","id")
);
--> statement-breakpoint
ALTER TABLE "workflow_versions" ADD CONSTRAINT "workflow_versions_application_version_scope_fk" FOREIGN KEY ("organization_id","project_id","application_id","application_version") REFERENCES "public"."application_versions"("organization_id","project_id","application_id","version") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_versions" ADD CONSTRAINT "workflow_versions_workflow_scope_fk" FOREIGN KEY ("organization_id","project_id","application_id","workflow_id") REFERENCES "public"."workflows"("organization_id","project_id","application_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflows" ADD CONSTRAINT "workflows_application_scope_fk" FOREIGN KEY ("organization_id","project_id","application_id") REFERENCES "public"."applications"("organization_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_versions_workflow_version_unique" ON "workflow_versions" USING btree ("workflow_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "workflows_application_slug_unique" ON "workflows" USING btree ("application_id","slug");--> statement-breakpoint
CREATE INDEX "workflows_scope_created_idx" ON "workflows" USING btree ("organization_id","project_id","application_id","created_at","id");