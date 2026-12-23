CREATE TABLE "dataset_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"dataset_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"source_revision" integer NOT NULL,
	"definition" jsonb NOT NULL,
	"content_hash" varchar(64) NOT NULL,
	"row_count" integer NOT NULL,
	"byte_size" integer NOT NULL,
	"published_by" varchar(255) NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "datasets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"slug" varchar(80) NOT NULL,
	"name" varchar(200) NOT NULL,
	"draft_revision" integer DEFAULT 1 NOT NULL,
	"draft_definition" jsonb NOT NULL,
	"current_version" integer,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "datasets_scope_id_unique" UNIQUE("organization_id","project_id","id")
);
--> statement-breakpoint
ALTER TABLE "dataset_versions" ADD CONSTRAINT "dataset_versions_dataset_scope_fk" FOREIGN KEY ("organization_id","project_id","dataset_id") REFERENCES "public"."datasets"("organization_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "datasets" ADD CONSTRAINT "datasets_project_scope_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."projects"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "dataset_versions_dataset_version_unique" ON "dataset_versions" USING btree ("dataset_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "datasets_project_slug_unique" ON "datasets" USING btree ("project_id","slug");--> statement-breakpoint
CREATE INDEX "datasets_scope_created_idx" ON "datasets" USING btree ("organization_id","project_id","created_at","id");