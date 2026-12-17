CREATE TABLE "audit_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer NOT NULL,
	"case_id" integer,
	"case_number" text,
	"action" text NOT NULL,
	"actor" text NOT NULL,
	"actor_uid" text,
	"changes_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cases" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer NOT NULL,
	"case_number" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"severity" text DEFAULT 'MEDIUM' NOT NULL,
	"assigned_to" text,
	"reporter_name" text,
	"is_deleted" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "custody_entries" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer NOT NULL,
	"evidence_item_id" integer NOT NULL,
	"action" text NOT NULL,
	"custodian" text NOT NULL,
	"notes" text NOT NULL,
	"timestamp" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "evidence_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer NOT NULL,
	"evidence_code" text NOT NULL,
	"case_id" integer NOT NULL,
	"case_number" text NOT NULL,
	"name" text NOT NULL,
	"artifact_type" text DEFAULT 'Log Artifact' NOT NULL,
	"source_host" text DEFAULT 'Unspecified host' NOT NULL,
	"size_bytes" bigint DEFAULT 0 NOT NULL,
	"expected_sha256" text NOT NULL,
	"observed_sha256" text,
	"comparison_performed" boolean DEFAULT false NOT NULL,
	"algorithm" text DEFAULT 'SHA-256' NOT NULL,
	"sha256_matches" boolean,
	"collected_by" text NOT NULL,
	"collected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"verified_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "organization_members" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer NOT NULL,
	"user_uid" text,
	"member_code" text NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"rbac_role" text DEFAULT 'Analyst' NOT NULL,
	"job_title" text DEFAULT 'DFIR Analyst' NOT NULL,
	"team" text DEFAULT 'Security Operations' NOT NULL,
	"specialization" text DEFAULT 'General DFIR' NOT NULL,
	"status" text DEFAULT 'Active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organizations" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organizations_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "timeline_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer NOT NULL,
	"event_code" text NOT NULL,
	"case_id" integer NOT NULL,
	"case_number" text NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"event_type" text DEFAULT 'Investigation update' NOT NULL,
	"record_type" text DEFAULT 'Recorded fact' NOT NULL,
	"description" text NOT NULL,
	"source_evidence" text DEFAULT 'Manual analyst entry' NOT NULL,
	"analysis_status" text DEFAULT 'Pending review' NOT NULL,
	"indicators" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"uid" text NOT NULL,
	"email" text NOT NULL,
	"display_name" text NOT NULL,
	"photo_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_uid_unique" UNIQUE("uid")
);
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."cases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cases" ADD CONSTRAINT "cases_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_entries" ADD CONSTRAINT "custody_entries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_entries" ADD CONSTRAINT "custody_entries_evidence_item_id_evidence_items_id_fk" FOREIGN KEY ("evidence_item_id") REFERENCES "public"."evidence_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence_items" ADD CONSTRAINT "evidence_items_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence_items" ADD CONSTRAINT "evidence_items_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_user_uid_users_uid_fk" FOREIGN KEY ("user_uid") REFERENCES "public"."users"("uid") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timeline_events" ADD CONSTRAINT "timeline_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timeline_events" ADD CONSTRAINT "timeline_events_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_org_created_idx" ON "audit_logs" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "cases_org_case_number_idx" ON "cases" USING btree ("organization_id","case_number");--> statement-breakpoint
CREATE INDEX "cases_org_updated_idx" ON "cases" USING btree ("organization_id","updated_at");--> statement-breakpoint
CREATE INDEX "custody_evidence_idx" ON "custody_entries" USING btree ("organization_id","evidence_item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "evidence_org_code_idx" ON "evidence_items" USING btree ("organization_id","evidence_code");--> statement-breakpoint
CREATE INDEX "evidence_org_case_idx" ON "evidence_items" USING btree ("organization_id","case_number");--> statement-breakpoint
CREATE UNIQUE INDEX "org_members_org_email_idx" ON "organization_members" USING btree ("organization_id","email");--> statement-breakpoint
CREATE INDEX "org_members_user_uid_idx" ON "organization_members" USING btree ("user_uid");--> statement-breakpoint
CREATE UNIQUE INDEX "events_org_code_idx" ON "timeline_events" USING btree ("organization_id","event_code");--> statement-breakpoint
CREATE INDEX "events_org_case_idx" ON "timeline_events" USING btree ("organization_id","case_number");