-- LIGAMENT STAGING SETUP. For the EMPTY staging project only. It copies structure, never data.
-- Built from the production structure captured 2026-12-22, after migrations 122 to 127.
-- Left out on purpose: the "notify-new-user" web request on profiles, so staging contacts nobody.
BEGIN;
DO $guard$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p', 'v', 'm')) OR EXISTS (SELECT 1 FROM auth.users) THEN
    RAISE EXCEPTION 'STOPPED: this project is not empty, so nothing was changed. Are you in the STAGING project?';
  END IF;
END
$guard$;
SET LOCAL check_function_bodies = off;
SET LOCAL search_path = public, extensions;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE TYPE public."onboarding_kickoff_type" AS ENUM ('calendly', 'availability', 'none');
CREATE TYPE public."onboarding_package_doc_role" AS ENUM ('agency_doc', 'project_doc', 'template');
CREATE OR REPLACE FUNCTION public.vendor_expertise_normalize(p_label text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE STRICT
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT btrim(regexp_replace(translate(p_label, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz'),
                              '[\x01-\x2f\x3a-\x40\x5b-\x60\x7b-\x7f ]+', ' ', 'g'));
$function$;
REVOKE ALL ON FUNCTION public."vendor_expertise_normalize"(p_label text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."vendor_expertise_normalize"(p_label text) TO authenticated;
GRANT EXECUTE ON FUNCTION public."vendor_expertise_normalize"(p_label text) TO service_role;
CREATE TABLE public."agency_library_documents" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "section" text NOT NULL,
  "kind" text NOT NULL,
  "label" text NOT NULL,
  "source_type" text DEFAULT 'file'::text NOT NULL,
  "external_url" text,
  "blob_url" text,
  "blob_path" text,
  "file_name" text,
  "file_type" text,
  "file_size" integer,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "client_id" uuid
);
CREATE TABLE public."agency_partner_invitations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "lead_org_id" uuid NOT NULL,
  "vendor_org_id" uuid,
  "partner_email" text NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "invited_at" timestamp with time zone DEFAULT now() NOT NULL,
  "accepted_at" timestamp with time zone,
  "confirmed_at" timestamp with time zone,
  "invitation_message" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."assignment_agreements" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "assignment_id" uuid NOT NULL,
  "agreement_type" text NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "signed_at" timestamp with time zone,
  "signed_by" uuid,
  "external_document_url" text,
  "template_label" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."bid_comparisons" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "response_ids_hash" text NOT NULL,
  "response_ids" jsonb NOT NULL,
  "scope_description" text,
  "narrative" text NOT NULL,
  "generated_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE public."bid_decompositions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "response_id" uuid NOT NULL,
  "org_id" uuid NOT NULL,
  "scope_type" text,
  "line_items" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "narrative_summary" text,
  "generated_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE public."bid_evaluation_scores" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "evaluation_id" uuid NOT NULL,
  "criterion_id" uuid,
  "weight" numeric(3,1) DEFAULT 1.0,
  "ai_score" numeric(3,1),
  "ai_rationale" text,
  "human_score" numeric(3,1),
  "human_notes" text,
  "is_overridden" boolean DEFAULT false,
  "created_at" timestamp with time zone DEFAULT now(),
  "rfp_criterion_key" text,
  "criterion_name_snapshot" text
);
CREATE TABLE public."bid_evaluations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "response_id" uuid NOT NULL,
  "org_id" uuid NOT NULL,
  "template_id" uuid,
  "status" text DEFAULT 'draft'::text,
  "composite_score" numeric(4,1),
  "ai_recommendation" text,
  "ranked_recommendation" text,
  "ranked_recommendation_group" text,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE public."bid_scoring_criteria" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "category" text,
  "default_weight" numeric(3,1) DEFAULT 1.0,
  "sort_order" integer DEFAULT 0,
  "is_active" boolean DEFAULT true,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE public."bid_scoring_templates" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "criteria_weights" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "is_default" boolean DEFAULT false,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE public."brief_interpretations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now(),
  "brief_text" text,
  "brief_file_url" text,
  "brief_title" text,
  "brief_summary" text,
  "analyses_requested" text[],
  "timeline_result" jsonb,
  "budget_result" jsonb,
  "campaigns_result" jsonb,
  "directors_result" jsonb,
  "project_id" uuid
);
CREATE TABLE public."budget_category_merges" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL,
  "from_category_id" uuid NOT NULL,
  "into_category_id" uuid NOT NULL,
  "merged_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."budget_document_ingests" (
  "document_id" uuid NOT NULL,
  "project_id" uuid NOT NULL,
  "state" text DEFAULT 'queued'::text NOT NULL,
  "error_code" text,
  "pages_total" integer,
  "pages_failed" integer,
  "entries_found" integer,
  "content_sha256" text NOT NULL,
  "content_type" text NOT NULL,
  "byte_size" integer NOT NULL,
  "uploaded_by" uuid,
  "attempts" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."budget_lines" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL,
  "category_id" uuid NOT NULL,
  "name" text NOT NULL,
  "estimate" numeric(14,2) NOT NULL,
  "archived_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "quantity" numeric(12,3),
  "unit_rate" numeric(14,2),
  "multiplier" numeric(12,3),
  "unit_label" text,
  "fee_or_cost" text
);
CREATE TABLE public."budget_project_categories" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL,
  "name" text NOT NULL,
  "fee_or_cost" text NOT NULL,
  "archived_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."budget_template_categories" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "name" text NOT NULL,
  "fee_or_cost" text NOT NULL,
  "archived_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."client_cash_flow" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL,
  "org_id" uuid NOT NULL,
  "label" text NOT NULL,
  "amount" numeric(14,2) NOT NULL,
  "currency" text DEFAULT 'USD'::text NOT NULL,
  "expected_date" date NOT NULL,
  "status" text DEFAULT 'expected'::text NOT NULL,
  "received_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."clients" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "name" text NOT NULL,
  "notes" text,
  "default_business_criteria" jsonb,
  "default_evaluation_criteria" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."contact_submissions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "title" text NOT NULL,
  "email" text NOT NULL,
  "phone" text,
  "company_type" text NOT NULL,
  "company_size" text NOT NULL,
  "interested_product" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE public."delivery_review_private" (
  "review_id" uuid NOT NULL,
  "org_id" uuid NOT NULL,
  "on_time_notes" text,
  "on_budget_notes" text,
  "client_feedback" text,
  "ai_delta_summary" text,
  "would_work_again" text,
  "budget_variance_pct" numeric(5,2),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."delivery_review_scores" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "review_id" uuid NOT NULL,
  "criterion_id" uuid NOT NULL,
  "weight" numeric(3,1) DEFAULT 1.0,
  "score" numeric(3,1),
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE public."delivery_reviews" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL,
  "partnership_id" uuid NOT NULL,
  "org_id" uuid NOT NULL,
  "assignment_id" uuid,
  "response_id" uuid,
  "status" text DEFAULT 'draft'::text,
  "composite_score" numeric(4,1),
  "on_time" text,
  "on_time_notes" text,
  "on_budget" text,
  "budget_variance_pct" numeric(5,2),
  "on_budget_notes" text,
  "would_work_again" text,
  "overall_satisfaction" numeric(3,1),
  "client_feedback" text,
  "ai_delta_summary" text,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE public."email_connections" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "provider" text NOT NULL,
  "access_token_encrypted" text,
  "refresh_token_encrypted" text,
  "token_expires_at" timestamp with time zone,
  "scopes" text,
  "connected_at" timestamp with time zone DEFAULT now(),
  "last_scan_at" timestamp with time zone,
  "scan_status" text DEFAULT 'idle'::text,
  "scan_results" jsonb,
  "status" text DEFAULT 'active'::text,
  "scan_run_token" uuid
);
CREATE TABLE public."invitation_requests" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "vendor_org_id" uuid NOT NULL,
  "agency_email" text NOT NULL,
  "agency_name" text,
  "status" text DEFAULT 'pending'::text,
  "message" text,
  "created_at" timestamp with time zone DEFAULT now(),
  "reviewed_at" timestamp with time zone
);
CREATE TABLE public."ledger_entries" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL,
  "source_document_id" uuid NOT NULL,
  "category_id" uuid NOT NULL,
  "original_category_id" uuid NOT NULL,
  "budget_line_id" uuid,
  "amount" numeric(14,2) NOT NULL,
  "payee_name" text,
  "entry_date" date,
  "category_confidence" numeric,
  "category_reasoning" text,
  "voided_at" timestamp with time zone,
  "void_reason" text,
  "duplicate_of" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "review_state" text DEFAULT 'accepted'::text NOT NULL,
  "reviewed_at" timestamp with time zone,
  "reviewed_by" uuid,
  "suspected_duplicate_of" uuid,
  "refund_of" uuid
);
CREATE TABLE public."milestone_events" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "vendor_org_id" uuid,
  "partnership_id" uuid,
  "actor_id" uuid,
  "actor_email" text,
  "actor_side" text NOT NULL,
  "event_type" text NOT NULL,
  "subject_type" text NOT NULL,
  "subject_id" uuid,
  "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."msa_agreements" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "partnership_id" uuid NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "document_url" text,
  "signed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."notifications" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "type" text NOT NULL,
  "title" text NOT NULL,
  "message" text,
  "link" text,
  "read" boolean DEFAULT false,
  "data" jsonb DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE public."onboarding_deployments" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL,
  "assignment_id" uuid NOT NULL,
  "org_id" uuid NOT NULL,
  "document_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "custom_message" text,
  "deployed_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."onboarding_package_documents" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "package_id" uuid NOT NULL,
  "document_role" onboarding_package_doc_role NOT NULL,
  "library_document_id" uuid,
  "label" text NOT NULL,
  "url" text NOT NULL,
  "sort_order" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."onboarding_packages" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL,
  "org_id" uuid NOT NULL,
  "partnership_id" uuid NOT NULL,
  "kickoff_type" onboarding_kickoff_type DEFAULT 'none'::onboarding_kickoff_type NOT NULL,
  "kickoff_url" text,
  "kickoff_availability" text,
  "status" text DEFAULT 'sent'::text NOT NULL,
  "partner_reviewed_at" timestamp with time zone,
  "custom_message" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."org_invitations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "email" text NOT NULL,
  "role" text DEFAULT 'member'::text NOT NULL,
  "token" text NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "invited_by" uuid,
  "accepted_by" uuid,
  "accepted_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."org_members" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "role" text DEFAULT 'member'::text NOT NULL,
  "invited_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."organizations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "primary_contact_user_id" uuid,
  "is_lead_agency" boolean DEFAULT false NOT NULL,
  "is_vendor" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "is_paid" boolean DEFAULT false NOT NULL
);
CREATE TABLE public."partner_access_requests" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "vendor_org_id" uuid NOT NULL,
  "lead_org_id" uuid NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "request_message" text,
  "created_at" timestamp with time zone DEFAULT now(),
  "reviewed_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE public."partner_rfp_inbox" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "lead_org_id" uuid NOT NULL,
  "vendor_org_id" uuid,
  "recipient_email" text,
  "partnership_id" uuid,
  "project_id" uuid,
  "scope_item_id" text NOT NULL,
  "scope_item_name" text NOT NULL,
  "scope_item_description" text,
  "estimated_budget" text,
  "timeline" text,
  "master_rfp_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "agency_company_name" text DEFAULT ''::text NOT NULL,
  "status" text DEFAULT 'new'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "response_deadline" timestamp with time zone,
  "partner_intent" text,
  "intent_set_at" timestamp with time zone,
  "viewed_at" timestamp with time zone,
  "invite_token" text,
  "invite_token_expires_at" timestamp with time zone,
  "claimed_at" timestamp with time zone,
  "nda_gate_enforced" boolean DEFAULT false NOT NULL,
  "nda_confirmed_at" timestamp with time zone,
  "agency_nda_notified_at" timestamp with time zone,
  "require_terms_disclosure" boolean DEFAULT true NOT NULL,
  "close_bidding_at_deadline" boolean DEFAULT false NOT NULL,
  "closed_at" timestamp with time zone,
  "rfp_line_id" uuid,
  "client_name_released" text
);
CREATE TABLE public."partner_rfp_response_private" (
  "response_id" uuid NOT NULL,
  "lead_org_id" uuid NOT NULL,
  "composite_score" numeric(4,1),
  "ai_summary_short" text,
  "ai_summary_detailed" text,
  "ai_summary_generated_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."partner_rfp_response_versions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "response_id" uuid NOT NULL,
  "vendor_org_id" uuid NOT NULL,
  "lead_org_id" uuid NOT NULL,
  "version_number" integer NOT NULL,
  "proposal_text" text,
  "budget_proposal" text,
  "timeline_proposal" text,
  "attachments" jsonb,
  "status_at_submission" text NOT NULL,
  "submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "change_notes" text
);
CREATE TABLE public."partner_rfp_responses" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "inbox_item_id" uuid,
  "vendor_org_id" uuid,
  "lead_org_id" uuid NOT NULL,
  "proposal_text" text DEFAULT ''::text NOT NULL,
  "budget_proposal" text DEFAULT ''::text NOT NULL,
  "timeline_proposal" text DEFAULT ''::text NOT NULL,
  "partner_display_name" text DEFAULT ''::text NOT NULL,
  "status" text DEFAULT 'draft'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "attachments" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "agency_feedback" text,
  "feedback_updated_at" timestamp with time zone,
  "payment_terms" jsonb,
  "submitted_at" timestamp with time zone,
  "business_criteria_responses" jsonb DEFAULT '{}'::jsonb,
  "ai_summary_short" text,
  "ai_summary_detailed" text,
  "ai_summary_generated_at" timestamp with time zone,
  "composite_score" numeric(4,1),
  "shortlisted_at" timestamp with time zone,
  "declined_at" timestamp with time zone,
  "meeting_requested_at" timestamp with time zone,
  "terms_disclosure" jsonb,
  "business_criteria_acknowledgments" jsonb,
  "budget_lines" jsonb,
  "proposal_sections" jsonb
);
CREATE TABLE public."partner_status_updates" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "project_assignment_id" uuid,
  "project_id" uuid,
  "partnership_id" uuid,
  "status" text NOT NULL,
  "budget_status" text NOT NULL,
  "completion_pct" integer DEFAULT 0 NOT NULL,
  "notes" text,
  "is_resolved" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."partner_vouches" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "lead_org_id" uuid NOT NULL,
  "vendor_org_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."partnership_owners" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "partnership_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "added_by" uuid,
  "added_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."partnership_private_notes" (
  "partnership_id" uuid NOT NULL,
  "lead_org_id" uuid NOT NULL,
  "notes" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."partnership_private_reliability" (
  "partnership_id" uuid NOT NULL,
  "lead_org_id" uuid NOT NULL,
  "reliability_summary" text,
  "reliability_summary_generated_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."partnership_profile_context" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "partnership_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "capabilities" jsonb,
  "credentials" jsonb,
  "payment_terms" jsonb,
  "bio" text,
  "reel_url" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."partnerships" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "lead_org_id" uuid NOT NULL,
  "vendor_org_id" uuid,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "invitation_message" text,
  "invited_at" timestamp with time zone DEFAULT now(),
  "accepted_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "partner_email" text,
  "nda_confirmed_at" timestamp with time zone,
  "nda_confirmed_by" uuid,
  "partnership_notes" jsonb,
  "msa_confirmed_at" timestamp with time zone,
  "msa_confirmed_by" uuid,
  "payment_terms_requests" jsonb DEFAULT '[]'::jsonb,
  "profile_status" text DEFAULT 'active'::text,
  "invitation_sent_at" timestamp with time zone,
  "reliability_summary" text,
  "reliability_summary_generated_at" timestamp with time zone,
  "contact_name" text,
  "company_name" text,
  "phone" text,
  "website" text
);
CREATE TABLE public."payment_milestones" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL,
  "partnership_id" uuid NOT NULL,
  "response_id" uuid,
  "title" text NOT NULL,
  "amount" numeric NOT NULL,
  "currency" text DEFAULT 'USD'::text NOT NULL,
  "due_date" date,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "paid_at" timestamp with time zone,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."profiles" (
  "id" uuid NOT NULL,
  "email" text,
  "full_name" text,
  "company_name" text,
  "role" text,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "is_paid" boolean DEFAULT false,
  "is_admin" boolean DEFAULT false,
  "demo_access" boolean DEFAULT false,
  "linked_agency_id" uuid,
  "is_discoverable" boolean DEFAULT false NOT NULL,
  "bio" text,
  "location" text,
  "website" text,
  "agency_type" text,
  "avatar_url" text,
  "display_name" text,
  "notification_preferences" jsonb,
  "meeting_url" text,
  "rate_info" jsonb,
  "payment_terms" text,
  "payment_terms_custom" text,
  "capabilities_overview_url" text,
  "credentials" jsonb DEFAULT '[]'::jsonb,
  "work_examples" jsonb DEFAULT '[]'::jsonb,
  "reel_url" text,
  "capabilities" jsonb DEFAULT '[]'::jsonb,
  "legal_entity_name" text,
  "legal_entity_type" text,
  "legal_ein" text,
  "legal_address" text,
  "legal_state_of_incorporation" text,
  "active_role" text DEFAULT 'agency'::text NOT NULL,
  "company_website" text,
  "secondary_role" text,
  "company_logo_url" text,
  "company_linkedin_url" text,
  "personal_linkedin_url" text,
  "default_nda_url" text,
  "business_criteria" jsonb DEFAULT '{}'::jsonb,
  "default_terms" jsonb,
  "title" text,
  "active_org_id" uuid
);
CREATE TABLE public."project_assignments" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL,
  "partnership_id" uuid NOT NULL,
  "status" text DEFAULT 'invited'::text NOT NULL,
  "invited_at" timestamp with time zone DEFAULT now(),
  "responded_at" timestamp with time zone,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "awarded_at" timestamp with time zone
);
CREATE TABLE public."project_documents" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL,
  "assignment_id" uuid,
  "uploaded_by" uuid NOT NULL,
  "name" text NOT NULL,
  "file_type" text,
  "file_size" bigint,
  "blob_url" text NOT NULL,
  "blob_path" text NOT NULL,
  "document_type" text NOT NULL,
  "visibility" text DEFAULT 'assignment'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE public."project_leads" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL,
  "user_id" uuid,
  "started_at" timestamp with time zone DEFAULT now() NOT NULL,
  "ended_at" timestamp with time zone,
  "role" text DEFAULT 'lead'::text NOT NULL
);
CREATE TABLE public."project_messages" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL,
  "assignment_id" uuid,
  "sender_id" uuid NOT NULL,
  "content" text NOT NULL,
  "message_type" text DEFAULT 'message'::text NOT NULL,
  "parent_id" uuid,
  "read_by" uuid[] DEFAULT '{}'::uuid[],
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE public."projects" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "name" text NOT NULL,
  "client_name" text,
  "description" text,
  "status" text DEFAULT 'draft'::text NOT NULL,
  "budget_range" text,
  "start_date" date,
  "end_date" date,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "client_id" uuid
);
CREATE TABLE public."rfp_magic_tokens" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "token" text NOT NULL,
  "org_id" uuid NOT NULL,
  "project_id" uuid,
  "scope_item_id" uuid,
  "vendor_email" text NOT NULL,
  "vendor_name" text,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "response_id" uuid,
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now(),
  "submitted_at" timestamp with time zone,
  "scope_item_name" text,
  "scope_item_description" text,
  "reference_materials" jsonb DEFAULT '[]'::jsonb,
  "business_criteria_required" jsonb DEFAULT '{}'::jsonb,
  "pool_status" text,
  "domain_match_profile_id" uuid,
  "require_terms_disclosure" boolean DEFAULT true NOT NULL,
  "response_deadline" timestamp with time zone,
  "budget_categories" jsonb,
  "evaluation_criteria" jsonb,
  "close_bidding_at_deadline" boolean DEFAULT false NOT NULL,
  "rfp_line_id" uuid,
  "attached_inbox_id" uuid,
  "client_name_released" text
);
CREATE TABLE public."rfp_record_lines" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "rfp_id" uuid NOT NULL,
  "lead_org_id" uuid NOT NULL,
  "scope_item_key" text NOT NULL,
  "scope_item_name" text NOT NULL,
  "scope_item_description" text,
  "estimated_budget" text,
  "released_budget" text,
  "sort_order" integer DEFAULT 0 NOT NULL
);
CREATE TABLE public."rfp_records" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "lead_org_id" uuid NOT NULL,
  "project_id" uuid,
  "source" text NOT NULL,
  "master_rfp" jsonb NOT NULL,
  "evaluation_criteria" jsonb,
  "budget_categories" jsonb,
  "business_criteria_required" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "output_template_config" jsonb,
  "total_budget" text,
  "show_client_to_vendors" boolean DEFAULT false NOT NULL,
  "client_name_snapshot" text,
  "response_deadline" timestamp with time zone,
  "close_bidding_at_deadline" boolean DEFAULT false NOT NULL,
  "require_terms_disclosure" boolean DEFAULT true NOT NULL,
  "nda_link" text,
  "broadcast_at" timestamp with time zone,
  "archived_at" timestamp with time zone,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "backfill_note" text
);
CREATE TABLE public."source_documents" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL,
  "partnership_id" uuid,
  "uploader_side" text NOT NULL,
  "visible_to_vendor" boolean DEFAULT false NOT NULL,
  "archived_at" timestamp with time zone,
  "file_name" text NOT NULL,
  "blob_path" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "kind" text DEFAULT 'file'::text NOT NULL
);
CREATE TABLE public."usage_tracking" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "month_start" date NOT NULL,
  "ai_analyses_count" integer DEFAULT 0 NOT NULL,
  "plan_tier" text DEFAULT 'starter'::text NOT NULL,
  "analyses_limit" integer DEFAULT 50 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE public."vendor_expertise_assignments" (
  "partnership_id" uuid NOT NULL,
  "tag_id" uuid NOT NULL,
  "lead_org_id" uuid NOT NULL,
  "created_by" uuid DEFAULT auth.uid(),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."vendor_expertise_tags" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "lead_org_id" uuid NOT NULL,
  "label" text NOT NULL,
  "normalized_label" text GENERATED ALWAYS AS (vendor_expertise_normalize(label)) STORED,
  "created_by" uuid DEFAULT auth.uid(),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE public."agency_library_documents" ADD CONSTRAINT "agency_library_documents_pkey" PRIMARY KEY (id);
ALTER TABLE public."agency_partner_invitations" ADD CONSTRAINT "agency_partner_invitations_pkey" PRIMARY KEY (id);
ALTER TABLE public."assignment_agreements" ADD CONSTRAINT "assignment_agreements_pkey" PRIMARY KEY (id);
ALTER TABLE public."bid_comparisons" ADD CONSTRAINT "bid_comparisons_pkey" PRIMARY KEY (id);
ALTER TABLE public."bid_decompositions" ADD CONSTRAINT "bid_decompositions_pkey" PRIMARY KEY (id);
ALTER TABLE public."bid_evaluation_scores" ADD CONSTRAINT "bid_evaluation_scores_pkey" PRIMARY KEY (id);
ALTER TABLE public."bid_evaluations" ADD CONSTRAINT "bid_evaluations_pkey" PRIMARY KEY (id);
ALTER TABLE public."bid_scoring_criteria" ADD CONSTRAINT "bid_scoring_criteria_pkey" PRIMARY KEY (id);
ALTER TABLE public."bid_scoring_templates" ADD CONSTRAINT "bid_scoring_templates_pkey" PRIMARY KEY (id);
ALTER TABLE public."brief_interpretations" ADD CONSTRAINT "brief_interpretations_pkey" PRIMARY KEY (id);
ALTER TABLE public."budget_category_merges" ADD CONSTRAINT "budget_category_merges_pkey" PRIMARY KEY (id);
ALTER TABLE public."budget_document_ingests" ADD CONSTRAINT "budget_document_ingests_pkey" PRIMARY KEY (document_id);
ALTER TABLE public."budget_lines" ADD CONSTRAINT "budget_lines_pkey" PRIMARY KEY (id);
ALTER TABLE public."budget_project_categories" ADD CONSTRAINT "budget_project_categories_pkey" PRIMARY KEY (id);
ALTER TABLE public."budget_template_categories" ADD CONSTRAINT "budget_template_categories_pkey" PRIMARY KEY (id);
ALTER TABLE public."client_cash_flow" ADD CONSTRAINT "client_cash_flow_pkey" PRIMARY KEY (id);
ALTER TABLE public."clients" ADD CONSTRAINT "clients_pkey" PRIMARY KEY (id);
ALTER TABLE public."contact_submissions" ADD CONSTRAINT "contact_submissions_pkey" PRIMARY KEY (id);
ALTER TABLE public."delivery_review_private" ADD CONSTRAINT "delivery_review_private_pkey" PRIMARY KEY (review_id);
ALTER TABLE public."delivery_review_scores" ADD CONSTRAINT "delivery_review_scores_pkey" PRIMARY KEY (id);
ALTER TABLE public."delivery_reviews" ADD CONSTRAINT "delivery_reviews_pkey" PRIMARY KEY (id);
ALTER TABLE public."email_connections" ADD CONSTRAINT "email_connections_pkey" PRIMARY KEY (id);
ALTER TABLE public."invitation_requests" ADD CONSTRAINT "invitation_requests_pkey" PRIMARY KEY (id);
ALTER TABLE public."ledger_entries" ADD CONSTRAINT "ledger_entries_pkey" PRIMARY KEY (id);
ALTER TABLE public."milestone_events" ADD CONSTRAINT "milestone_events_pkey" PRIMARY KEY (id);
ALTER TABLE public."msa_agreements" ADD CONSTRAINT "msa_agreements_pkey" PRIMARY KEY (id);
ALTER TABLE public."notifications" ADD CONSTRAINT "notifications_pkey" PRIMARY KEY (id);
ALTER TABLE public."onboarding_deployments" ADD CONSTRAINT "onboarding_deployments_pkey" PRIMARY KEY (id);
ALTER TABLE public."onboarding_package_documents" ADD CONSTRAINT "onboarding_package_documents_pkey" PRIMARY KEY (id);
ALTER TABLE public."onboarding_packages" ADD CONSTRAINT "onboarding_packages_pkey" PRIMARY KEY (id);
ALTER TABLE public."org_invitations" ADD CONSTRAINT "org_invitations_pkey" PRIMARY KEY (id);
ALTER TABLE public."org_members" ADD CONSTRAINT "org_members_pkey" PRIMARY KEY (id);
ALTER TABLE public."organizations" ADD CONSTRAINT "organizations_pkey" PRIMARY KEY (id);
ALTER TABLE public."partner_access_requests" ADD CONSTRAINT "partner_access_requests_pkey" PRIMARY KEY (id);
ALTER TABLE public."partner_rfp_inbox" ADD CONSTRAINT "partner_rfp_inbox_pkey" PRIMARY KEY (id);
ALTER TABLE public."partner_rfp_response_private" ADD CONSTRAINT "partner_rfp_response_private_pkey" PRIMARY KEY (response_id);
ALTER TABLE public."partner_rfp_response_versions" ADD CONSTRAINT "partner_rfp_response_versions_pkey" PRIMARY KEY (id);
ALTER TABLE public."partner_rfp_responses" ADD CONSTRAINT "partner_rfp_responses_pkey" PRIMARY KEY (id);
ALTER TABLE public."partner_status_updates" ADD CONSTRAINT "partner_status_updates_pkey" PRIMARY KEY (id);
ALTER TABLE public."partner_vouches" ADD CONSTRAINT "partner_vouches_pkey" PRIMARY KEY (id);
ALTER TABLE public."partnership_owners" ADD CONSTRAINT "partnership_owners_pkey" PRIMARY KEY (id);
ALTER TABLE public."partnership_private_notes" ADD CONSTRAINT "partnership_private_notes_pkey" PRIMARY KEY (partnership_id);
ALTER TABLE public."partnership_private_reliability" ADD CONSTRAINT "partnership_private_reliability_pkey" PRIMARY KEY (partnership_id);
ALTER TABLE public."partnership_profile_context" ADD CONSTRAINT "partnership_profile_context_pkey" PRIMARY KEY (id);
ALTER TABLE public."partnerships" ADD CONSTRAINT "partnerships_pkey" PRIMARY KEY (id);
ALTER TABLE public."payment_milestones" ADD CONSTRAINT "payment_milestones_pkey" PRIMARY KEY (id);
ALTER TABLE public."profiles" ADD CONSTRAINT "profiles_pkey" PRIMARY KEY (id);
ALTER TABLE public."project_assignments" ADD CONSTRAINT "project_assignments_pkey" PRIMARY KEY (id);
ALTER TABLE public."project_documents" ADD CONSTRAINT "project_documents_pkey" PRIMARY KEY (id);
ALTER TABLE public."project_leads" ADD CONSTRAINT "project_leads_pkey" PRIMARY KEY (id);
ALTER TABLE public."project_messages" ADD CONSTRAINT "project_messages_pkey" PRIMARY KEY (id);
ALTER TABLE public."projects" ADD CONSTRAINT "projects_pkey" PRIMARY KEY (id);
ALTER TABLE public."rfp_magic_tokens" ADD CONSTRAINT "rfp_magic_tokens_pkey" PRIMARY KEY (id);
ALTER TABLE public."rfp_record_lines" ADD CONSTRAINT "rfp_record_lines_pkey" PRIMARY KEY (id);
ALTER TABLE public."rfp_records" ADD CONSTRAINT "rfp_records_pkey" PRIMARY KEY (id);
ALTER TABLE public."source_documents" ADD CONSTRAINT "source_documents_pkey" PRIMARY KEY (id);
ALTER TABLE public."usage_tracking" ADD CONSTRAINT "usage_tracking_pkey" PRIMARY KEY (id);
ALTER TABLE public."vendor_expertise_assignments" ADD CONSTRAINT "vendor_expertise_assignments_pkey" PRIMARY KEY (partnership_id, tag_id);
ALTER TABLE public."vendor_expertise_tags" ADD CONSTRAINT "vendor_expertise_tags_pkey" PRIMARY KEY (id);
ALTER TABLE public."assignment_agreements" ADD CONSTRAINT "assignment_agreements_unique_type" UNIQUE (assignment_id, agreement_type);
ALTER TABLE public."bid_comparisons" ADD CONSTRAINT "bid_comparisons_agency_id_response_ids_hash_key" UNIQUE (org_id, response_ids_hash);
ALTER TABLE public."bid_decompositions" ADD CONSTRAINT "bid_decompositions_response_id_key" UNIQUE (response_id);
ALTER TABLE public."bid_evaluation_scores" ADD CONSTRAINT "bid_evaluation_scores_evaluation_id_criterion_id_key" UNIQUE (evaluation_id, criterion_id);
ALTER TABLE public."bid_evaluations" ADD CONSTRAINT "bid_evaluations_response_id_key" UNIQUE (response_id);
ALTER TABLE public."bid_scoring_criteria" ADD CONSTRAINT "bid_scoring_criteria_agency_id_name_key" UNIQUE (org_id, name);
ALTER TABLE public."bid_scoring_templates" ADD CONSTRAINT "bid_scoring_templates_agency_id_name_key" UNIQUE (org_id, name);
ALTER TABLE public."budget_category_merges" ADD CONSTRAINT "budget_category_merges_from_once" UNIQUE (from_category_id);
ALTER TABLE public."budget_document_ingests" ADD CONSTRAINT "budget_document_ingests_project_sha_key" UNIQUE (project_id, content_sha256);
ALTER TABLE public."budget_lines" ADD CONSTRAINT "budget_lines_project_id_id_key" UNIQUE (project_id, id);
ALTER TABLE public."budget_project_categories" ADD CONSTRAINT "budget_project_categories_project_id_id_key" UNIQUE (project_id, id);
ALTER TABLE public."delivery_review_scores" ADD CONSTRAINT "delivery_review_scores_review_id_criterion_id_key" UNIQUE (review_id, criterion_id);
ALTER TABLE public."delivery_reviews" ADD CONSTRAINT "delivery_reviews_project_id_partnership_id_key" UNIQUE (project_id, partnership_id);
ALTER TABLE public."email_connections" ADD CONSTRAINT "email_connections_user_id_provider_key" UNIQUE (user_id, provider);
ALTER TABLE public."invitation_requests" ADD CONSTRAINT "invitation_requests_partner_id_agency_email_key" UNIQUE (vendor_org_id, agency_email);
ALTER TABLE public."ledger_entries" ADD CONSTRAINT "ledger_entries_project_id_id_key" UNIQUE (project_id, id);
ALTER TABLE public."org_invitations" ADD CONSTRAINT "org_invitations_token_key" UNIQUE (token);
ALTER TABLE public."org_members" ADD CONSTRAINT "org_members_org_user_unique" UNIQUE (org_id, user_id);
ALTER TABLE public."partner_access_requests" ADD CONSTRAINT "partner_access_requests_partner_id_agency_id_key" UNIQUE (vendor_org_id, lead_org_id);
ALTER TABLE public."partner_rfp_inbox" ADD CONSTRAINT "partner_rfp_inbox_invite_token_key" UNIQUE (invite_token);
ALTER TABLE public."partner_rfp_responses" ADD CONSTRAINT "partner_rfp_responses_one_per_inbox_partner" UNIQUE (inbox_item_id, vendor_org_id);
ALTER TABLE public."partner_vouches" ADD CONSTRAINT "partner_vouches_voucher_agency_id_vouched_partner_id_key" UNIQUE (lead_org_id, vendor_org_id);
ALTER TABLE public."partnership_owners" ADD CONSTRAINT "partnership_owners_one_per_person" UNIQUE (partnership_id, user_id);
ALTER TABLE public."partnership_profile_context" ADD CONSTRAINT "partnership_profile_context_partnership_id_user_id_key" UNIQUE (partnership_id, user_id);
ALTER TABLE public."partnerships" ADD CONSTRAINT "partnerships_agency_id_partner_id_key" UNIQUE (lead_org_id, vendor_org_id);
ALTER TABLE public."project_assignments" ADD CONSTRAINT "project_assignments_project_id_partnership_id_key" UNIQUE (project_id, partnership_id);
ALTER TABLE public."rfp_magic_tokens" ADD CONSTRAINT "rfp_magic_tokens_token_key" UNIQUE (token);
ALTER TABLE public."rfp_magic_tokens" ADD CONSTRAINT "rfp_magic_tokens_unique_invite" UNIQUE (org_id, project_id, vendor_email);
ALTER TABLE public."rfp_record_lines" ADD CONSTRAINT "rfp_record_lines_rfp_id_scope_item_key_key" UNIQUE (rfp_id, scope_item_key);
ALTER TABLE public."source_documents" ADD CONSTRAINT "source_documents_project_id_id_key" UNIQUE (project_id, id);
ALTER TABLE public."usage_tracking" ADD CONSTRAINT "usage_tracking_agency_id_month_start_key" UNIQUE (org_id, month_start);
ALTER TABLE public."vendor_expertise_tags" ADD CONSTRAINT "vendor_expertise_tags_id_org_unique" UNIQUE (id, lead_org_id);
ALTER TABLE public."vendor_expertise_tags" ADD CONSTRAINT "vendor_expertise_tags_org_label_unique" UNIQUE (lead_org_id, normalized_label);
ALTER TABLE public."agency_library_documents" ADD CONSTRAINT "agency_library_documents_kind_check" CHECK ((kind = ANY (ARRAY['nda'::text, 'msa'::text, 'sow'::text, 'client_brief'::text, 'master_brief'::text, 'partner_brief'::text, 'budget'::text, 'timeline'::text, 'other'::text])));
ALTER TABLE public."agency_library_documents" ADD CONSTRAINT "agency_library_documents_section_check" CHECK ((section = ANY (ARRAY['agency'::text, 'templates'::text])));
ALTER TABLE public."agency_library_documents" ADD CONSTRAINT "agency_library_documents_source_type_check" CHECK ((source_type = ANY (ARRAY['file'::text, 'url'::text])));
ALTER TABLE public."agency_partner_invitations" ADD CONSTRAINT "agency_partner_invitations_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'confirmed'::text, 'declined'::text])));
ALTER TABLE public."assignment_agreements" ADD CONSTRAINT "assignment_agreements_agreement_type_check" CHECK ((agreement_type = ANY (ARRAY['nda'::text, 'sow'::text])));
ALTER TABLE public."assignment_agreements" ADD CONSTRAINT "assignment_agreements_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'sent'::text, 'viewed'::text, 'signed'::text, 'declined'::text])));
ALTER TABLE public."bid_evaluation_scores" ADD CONSTRAINT "bid_evaluation_scores_exactly_one_criterion" CHECK ((((criterion_id IS NOT NULL) AND (rfp_criterion_key IS NULL)) OR ((criterion_id IS NULL) AND (rfp_criterion_key IS NOT NULL))));
ALTER TABLE public."bid_evaluations" ADD CONSTRAINT "bid_evaluations_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'in_progress'::text, 'complete'::text])));
ALTER TABLE public."budget_category_merges" ADD CONSTRAINT "budget_category_merges_not_self" CHECK ((from_category_id <> into_category_id));
ALTER TABLE public."budget_document_ingests" ADD CONSTRAINT "budget_document_ingests_attempts_check" CHECK (((attempts >= 0) AND (attempts <= 5)));
ALTER TABLE public."budget_document_ingests" ADD CONSTRAINT "budget_document_ingests_content_type_check" CHECK ((content_type = ANY (ARRAY['application/pdf'::text, 'image/jpeg'::text, 'image/png'::text, 'image/webp'::text, 'image/gif'::text])));
ALTER TABLE public."budget_document_ingests" ADD CONSTRAINT "budget_document_ingests_counts_check" CHECK (((COALESCE(pages_total, 0) >= 0) AND (COALESCE(pages_failed, 0) >= 0) AND (COALESCE(entries_found, 0) >= 0) AND ((pages_failed IS NULL) OR (pages_total IS NULL) OR (pages_failed <= pages_total))));
ALTER TABLE public."budget_document_ingests" ADD CONSTRAINT "budget_document_ingests_error_code_check" CHECK (((error_code IS NULL) OR (error_code ~ '^[a-z_]{1,40}$'::text)));
ALTER TABLE public."budget_document_ingests" ADD CONSTRAINT "budget_document_ingests_extracted_clean" CHECK (((state <> 'extracted'::text) OR ((pages_total IS NOT NULL) AND (COALESCE(pages_failed, 0) = 0) AND (entries_found IS NOT NULL))));
ALTER TABLE public."budget_document_ingests" ADD CONSTRAINT "budget_document_ingests_failed_has_code" CHECK (((state <> 'failed'::text) OR (error_code IS NOT NULL)));
ALTER TABLE public."budget_document_ingests" ADD CONSTRAINT "budget_document_ingests_partial_has_failed_page" CHECK (((state <> 'partial'::text) OR ((pages_total IS NOT NULL) AND (pages_failed > 0) AND (entries_found IS NOT NULL))));
ALTER TABLE public."budget_document_ingests" ADD CONSTRAINT "budget_document_ingests_sha_check" CHECK ((content_sha256 ~ '^[0-9a-f]{64}$'::text));
ALTER TABLE public."budget_document_ingests" ADD CONSTRAINT "budget_document_ingests_size_check" CHECK (((byte_size > 0) AND (byte_size <= 4194304)));
ALTER TABLE public."budget_document_ingests" ADD CONSTRAINT "budget_document_ingests_state_check" CHECK ((state = ANY (ARRAY['queued'::text, 'extracting'::text, 'extracted'::text, 'failed'::text, 'partial'::text])));
ALTER TABLE public."budget_lines" ADD CONSTRAINT "budget_lines_fee_or_cost_check" CHECK (((fee_or_cost IS NULL) OR (fee_or_cost = ANY (ARRAY['fee'::text, 'cost'::text]))));
ALTER TABLE public."budget_lines" ADD CONSTRAINT "budget_lines_multiplier_positive" CHECK (((multiplier IS NULL) OR (multiplier > (0)::numeric)));
ALTER TABLE public."budget_lines" ADD CONSTRAINT "budget_lines_name_present" CHECK ((btrim(name) <> ''::text));
ALTER TABLE public."budget_lines" ADD CONSTRAINT "budget_lines_quantity_positive" CHECK (((quantity IS NULL) OR (quantity > (0)::numeric)));
ALTER TABLE public."budget_lines" ADD CONSTRAINT "budget_lines_unit_label_shape" CHECK (((unit_label IS NULL) OR ((unit_label = btrim(unit_label)) AND ((char_length(unit_label) >= 1) AND (char_length(unit_label) <= 24)))));
ALTER TABLE public."budget_project_categories" ADD CONSTRAINT "budget_project_categories_fee_or_cost_check" CHECK ((fee_or_cost = ANY (ARRAY['fee'::text, 'cost'::text])));
ALTER TABLE public."budget_project_categories" ADD CONSTRAINT "budget_project_categories_name_present" CHECK ((btrim(name) <> ''::text));
ALTER TABLE public."budget_template_categories" ADD CONSTRAINT "budget_template_categories_fee_or_cost_check" CHECK ((fee_or_cost = ANY (ARRAY['fee'::text, 'cost'::text])));
ALTER TABLE public."budget_template_categories" ADD CONSTRAINT "budget_template_categories_name_present" CHECK ((btrim(name) <> ''::text));
ALTER TABLE public."client_cash_flow" ADD CONSTRAINT "client_cash_flow_status_check" CHECK ((status = ANY (ARRAY['expected'::text, 'received'::text])));
ALTER TABLE public."delivery_review_private" ADD CONSTRAINT "delivery_review_private_would_work_again_check" CHECK ((would_work_again = ANY (ARRAY['yes'::text, 'likely'::text, 'unlikely'::text, 'no'::text])));
ALTER TABLE public."delivery_reviews" ADD CONSTRAINT "delivery_reviews_on_budget_check" CHECK ((on_budget = ANY (ARRAY['yes'::text, 'no'::text, 'over'::text, 'under'::text])));
ALTER TABLE public."delivery_reviews" ADD CONSTRAINT "delivery_reviews_on_time_check" CHECK ((on_time = ANY (ARRAY['yes'::text, 'no'::text, 'partial'::text])));
ALTER TABLE public."delivery_reviews" ADD CONSTRAINT "delivery_reviews_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'in_progress'::text, 'complete'::text])));
ALTER TABLE public."delivery_reviews" ADD CONSTRAINT "delivery_reviews_would_work_again_check" CHECK ((would_work_again = ANY (ARRAY['yes'::text, 'likely'::text, 'unlikely'::text, 'no'::text])));
ALTER TABLE public."email_connections" ADD CONSTRAINT "email_connections_provider_check" CHECK ((provider = ANY (ARRAY['google'::text, 'microsoft'::text])));
ALTER TABLE public."email_connections" ADD CONSTRAINT "email_connections_scan_status_check" CHECK ((scan_status = ANY (ARRAY['idle'::text, 'scanning'::text, 'complete'::text, 'error'::text])));
ALTER TABLE public."email_connections" ADD CONSTRAINT "email_connections_status_check" CHECK ((status = ANY (ARRAY['active'::text, 'revoked'::text, 'expired'::text])));
ALTER TABLE public."invitation_requests" ADD CONSTRAINT "invitation_requests_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'declined'::text])));
ALTER TABLE public."ledger_entries" ADD CONSTRAINT "ledger_entries_duplicate_not_self" CHECK (((duplicate_of IS NULL) OR (duplicate_of <> id)));
ALTER TABLE public."ledger_entries" ADD CONSTRAINT "ledger_entries_duplicate_requires_void" CHECK (((duplicate_of IS NULL) OR (voided_at IS NOT NULL)));
ALTER TABLE public."ledger_entries" ADD CONSTRAINT "ledger_entries_refund_is_negative" CHECK (((refund_of IS NULL) OR (amount < (0)::numeric)));
ALTER TABLE public."ledger_entries" ADD CONSTRAINT "ledger_entries_refund_not_self" CHECK (((refund_of IS NULL) OR (refund_of <> id)));
ALTER TABLE public."ledger_entries" ADD CONSTRAINT "ledger_entries_rejected_is_voided" CHECK (((review_state <> 'rejected'::text) OR (voided_at IS NOT NULL)));
ALTER TABLE public."ledger_entries" ADD CONSTRAINT "ledger_entries_review_state_check" CHECK ((review_state = ANY (ARRAY['needs_review'::text, 'accepted'::text, 'rejected'::text])));
ALTER TABLE public."ledger_entries" ADD CONSTRAINT "ledger_entries_reviewed_together" CHECK (((reviewed_at IS NULL) = (reviewed_by IS NULL)));
ALTER TABLE public."ledger_entries" ADD CONSTRAINT "ledger_entries_suspected_duplicate_not_self" CHECK (((suspected_duplicate_of IS NULL) OR (suspected_duplicate_of <> id)));
ALTER TABLE public."milestone_events" ADD CONSTRAINT "milestone_events_actor_side_check" CHECK ((actor_side = ANY (ARRAY['agency'::text, 'vendor'::text])));
ALTER TABLE public."msa_agreements" ADD CONSTRAINT "msa_agreements_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'sent'::text, 'signed'::text, 'expired'::text])));
ALTER TABLE public."notifications" ADD CONSTRAINT "notifications_type_check" CHECK ((type = ANY (ARRAY['partnership_invitation'::text, 'partnership_accepted'::text, 'project_assignment'::text, 'project_accepted'::text, 'project_declined'::text, 'new_message'::text, 'document_uploaded'::text, 'project_awarded'::text, 'partnership_declined'::text, 'onboarding_deployed'::text, 'bid_submitted'::text, 'rfp_closed'::text, 'rfp_not_selected'::text])));
ALTER TABLE public."onboarding_packages" ADD CONSTRAINT "onboarding_packages_status_check" CHECK ((status = ANY (ARRAY['sent'::text, 'reviewed'::text])));
ALTER TABLE public."org_invitations" ADD CONSTRAINT "org_invitations_role_check" CHECK ((role = ANY (ARRAY['owner'::text, 'admin'::text, 'member'::text])));
ALTER TABLE public."org_invitations" ADD CONSTRAINT "org_invitations_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'revoked'::text, 'expired'::text, 'declined'::text])));
ALTER TABLE public."org_members" ADD CONSTRAINT "org_members_role_check" CHECK ((role = ANY (ARRAY['owner'::text, 'admin'::text, 'member'::text])));
ALTER TABLE public."organizations" ADD CONSTRAINT "organizations_has_a_capability" CHECK ((is_lead_agency OR is_vendor));
ALTER TABLE public."partner_access_requests" ADD CONSTRAINT "partner_access_requests_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'declined'::text])));
ALTER TABLE public."partner_rfp_inbox" ADD CONSTRAINT "partner_rfp_inbox_partner_intent_check" CHECK ((partner_intent = ANY (ARRAY['will_respond'::text, 'has_questions'::text, 'requesting_call'::text])));
ALTER TABLE public."partner_rfp_inbox" ADD CONSTRAINT "partner_rfp_inbox_recipient" CHECK (((vendor_org_id IS NOT NULL) OR ((recipient_email IS NOT NULL) AND (length(TRIM(BOTH FROM recipient_email)) > 0))));
ALTER TABLE public."partner_rfp_inbox" ADD CONSTRAINT "partner_rfp_inbox_status_check" CHECK ((status = ANY (ARRAY['new'::text, 'viewed'::text, 'bid_submitted'::text, 'feedback_received'::text, 'revision_submitted'::text, 'shortlisted'::text, 'meeting_requested'::text, 'awarded'::text, 'declined'::text, 'closed'::text, 'not_selected'::text])));
ALTER TABLE public."partner_rfp_response_versions" ADD CONSTRAINT "partner_rfp_response_versions_version_number_check" CHECK ((version_number > 0));
ALTER TABLE public."partner_rfp_responses" ADD CONSTRAINT "partner_rfp_responses_max_six_attachments" CHECK ((jsonb_array_length(COALESCE(attachments, '[]'::jsonb)) <= 6));
ALTER TABLE public."partner_rfp_responses" ADD CONSTRAINT "partner_rfp_responses_status_check" CHECK ((status = ANY (ARRAY['submitted'::text, 'under_review'::text, 'shortlisted'::text, 'meeting_requested'::text, 'awarded'::text, 'declined'::text, 'draft'::text])));
ALTER TABLE public."partner_status_updates" ADD CONSTRAINT "partner_status_updates_budget_status_check" CHECK ((budget_status = ANY (ARRAY['on_budget'::text, 'over_budget'::text, 'incremental_needed'::text, 'scope_creep'::text])));
ALTER TABLE public."partner_status_updates" ADD CONSTRAINT "partner_status_updates_completion_pct_check" CHECK (((completion_pct >= 0) AND (completion_pct <= 100)));
ALTER TABLE public."partner_status_updates" ADD CONSTRAINT "partner_status_updates_status_check" CHECK ((status = ANY (ARRAY['on_track'::text, 'at_risk'::text, 'delayed'::text, 'blocked'::text, 'complete'::text])));
ALTER TABLE public."partnerships" ADD CONSTRAINT "partnerships_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text, 'suspended'::text, 'terminated'::text, 'removed'::text])));
ALTER TABLE public."payment_milestones" ADD CONSTRAINT "payment_milestones_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'invoiced'::text, 'paid'::text])));
ALTER TABLE public."profiles" ADD CONSTRAINT "profiles_active_role_check" CHECK ((active_role = ANY (ARRAY['agency'::text, 'partner'::text])));
ALTER TABLE public."profiles" ADD CONSTRAINT "profiles_role_check" CHECK ((role = ANY (ARRAY['agency'::text, 'partner'::text])));
ALTER TABLE public."profiles" ADD CONSTRAINT "profiles_secondary_role_check" CHECK ((secondary_role = ANY (ARRAY['agency'::text, 'partner'::text])));
ALTER TABLE public."project_assignments" ADD CONSTRAINT "project_assignments_status_check" CHECK ((status = ANY (ARRAY['invited'::text, 'accepted'::text, 'declined'::text, 'awarded'::text, 'completed'::text, 'withdrawn'::text])));
ALTER TABLE public."project_documents" ADD CONSTRAINT "project_documents_document_type_check" CHECK ((document_type = ANY (ARRAY['rfp'::text, 'bid'::text, 'contract'::text, 'deliverable'::text, 'brief'::text, 'feedback'::text, 'other'::text])));
ALTER TABLE public."project_documents" ADD CONSTRAINT "project_documents_visibility_check" CHECK ((visibility = ANY (ARRAY['agency_only'::text, 'assignment'::text, 'all_partners'::text])));
ALTER TABLE public."project_leads" ADD CONSTRAINT "project_leads_interval_ordered" CHECK (((ended_at IS NULL) OR (ended_at >= started_at)));
ALTER TABLE public."project_leads" ADD CONSTRAINT "project_leads_role_valid" CHECK ((role = ANY (ARRAY['lead'::text, 'contributor'::text])));
ALTER TABLE public."project_messages" ADD CONSTRAINT "project_messages_message_type_check" CHECK ((message_type = ANY (ARRAY['message'::text, 'feedback'::text, 'question'::text, 'update'::text, 'system'::text])));
ALTER TABLE public."projects" ADD CONSTRAINT "projects_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'onboarding'::text, 'active'::text, 'on_hold'::text, 'completed'::text])));
ALTER TABLE public."rfp_records" ADD CONSTRAINT "rfp_records_source_check" CHECK ((source = ANY (ARRAY['wizard'::text, 'magic_link'::text, 'backfill'::text])));
ALTER TABLE public."source_documents" ADD CONSTRAINT "source_documents_blob_path_present" CHECK (((blob_path IS NULL) OR (btrim(blob_path) <> ''::text)));
ALTER TABLE public."source_documents" ADD CONSTRAINT "source_documents_file_has_blob" CHECK (((kind = 'manual'::text) OR (blob_path IS NOT NULL)));
ALTER TABLE public."source_documents" ADD CONSTRAINT "source_documents_file_name_present" CHECK ((btrim(file_name) <> ''::text));
ALTER TABLE public."source_documents" ADD CONSTRAINT "source_documents_kind_check" CHECK ((kind = ANY (ARRAY['file'::text, 'manual'::text])));
ALTER TABLE public."source_documents" ADD CONSTRAINT "source_documents_manual_is_agency" CHECK (((kind = 'file'::text) OR (uploader_side = 'agency'::text)));
ALTER TABLE public."source_documents" ADD CONSTRAINT "source_documents_toggle_needs_partnership" CHECK (((NOT visible_to_vendor) OR (partnership_id IS NOT NULL)));
ALTER TABLE public."source_documents" ADD CONSTRAINT "source_documents_uploader_side_check" CHECK ((uploader_side = ANY (ARRAY['agency'::text, 'vendor'::text])));
ALTER TABLE public."source_documents" ADD CONSTRAINT "source_documents_vendor_has_partnership" CHECK (((uploader_side <> 'vendor'::text) OR (partnership_id IS NOT NULL)));
ALTER TABLE public."vendor_expertise_tags" ADD CONSTRAINT "vendor_expertise_tags_label_has_text" CHECK ((vendor_expertise_normalize(label) <> ''::text));
ALTER TABLE public."vendor_expertise_tags" ADD CONSTRAINT "vendor_expertise_tags_label_shape" CHECK (((label = btrim(label)) AND ((char_length(label) >= 1) AND (char_length(label) <= 60))));
CREATE INDEX agency_library_documents_client_id_idx ON public.agency_library_documents USING btree (client_id) WHERE (client_id IS NOT NULL);
CREATE INDEX idx_agency_library_agency ON public.agency_library_documents USING btree (org_id);
CREATE INDEX idx_agency_library_agency_section ON public.agency_library_documents USING btree (org_id, section);
CREATE INDEX idx_invitations_agency_id ON public.agency_partner_invitations USING btree (lead_org_id);
CREATE INDEX idx_invitations_partner_email ON public.agency_partner_invitations USING btree (partner_email);
CREATE INDEX idx_invitations_partner_id ON public.agency_partner_invitations USING btree (vendor_org_id);
CREATE INDEX idx_invitations_status ON public.agency_partner_invitations USING btree (status);
CREATE INDEX idx_assignment_agreements_assignment ON public.assignment_agreements USING btree (assignment_id);
CREATE INDEX idx_bid_comparisons_agency ON public.bid_comparisons USING btree (org_id);
CREATE INDEX idx_bid_decompositions_agency ON public.bid_decompositions USING btree (org_id);
CREATE UNIQUE INDEX bid_evaluation_scores_one_per_rfp_criterion ON public.bid_evaluation_scores USING btree (evaluation_id, rfp_criterion_key) WHERE (rfp_criterion_key IS NOT NULL);
CREATE INDEX idx_bid_evaluation_scores_evaluation ON public.bid_evaluation_scores USING btree (evaluation_id);
CREATE INDEX idx_bid_evaluations_agency ON public.bid_evaluations USING btree (org_id);
CREATE INDEX idx_bid_scoring_criteria_agency ON public.bid_scoring_criteria USING btree (org_id);
CREATE INDEX idx_bid_scoring_templates_agency ON public.bid_scoring_templates USING btree (org_id);
CREATE INDEX budget_category_merges_into_idx ON public.budget_category_merges USING btree (into_category_id);
CREATE INDEX budget_category_merges_project_idx ON public.budget_category_merges USING btree (project_id);
CREATE INDEX budget_document_ingests_project_idx ON public.budget_document_ingests USING btree (project_id);
CREATE INDEX budget_lines_project_category_idx ON public.budget_lines USING btree (project_id, category_id);
CREATE INDEX budget_template_categories_org_idx ON public.budget_template_categories USING btree (org_id);
CREATE INDEX idx_client_cash_flow_agency ON public.client_cash_flow USING btree (org_id);
CREATE INDEX idx_client_cash_flow_expected_date ON public.client_cash_flow USING btree (expected_date);
CREATE INDEX idx_client_cash_flow_project ON public.client_cash_flow USING btree (project_id);
CREATE INDEX clients_agency_id_idx ON public.clients USING btree (org_id);
CREATE INDEX clients_agency_lower_name_idx ON public.clients USING btree (org_id, lower(name));
CREATE INDEX idx_contact_submissions_created_at ON public.contact_submissions USING btree (created_at DESC);
CREATE INDEX idx_contact_submissions_email ON public.contact_submissions USING btree (email);
CREATE INDEX delivery_review_private_org_id_idx ON public.delivery_review_private USING btree (org_id);
CREATE INDEX idx_delivery_review_scores_review ON public.delivery_review_scores USING btree (review_id);
CREATE INDEX idx_delivery_reviews_agency ON public.delivery_reviews USING btree (org_id);
CREATE INDEX idx_delivery_reviews_partnership ON public.delivery_reviews USING btree (partnership_id);
CREATE INDEX idx_delivery_reviews_project ON public.delivery_reviews USING btree (project_id);
CREATE INDEX idx_delivery_reviews_response ON public.delivery_reviews USING btree (response_id);
CREATE INDEX ledger_entries_budget_line_idx ON public.ledger_entries USING btree (budget_line_id) WHERE (budget_line_id IS NOT NULL);
CREATE INDEX ledger_entries_document_idx ON public.ledger_entries USING btree (source_document_id);
CREATE INDEX ledger_entries_duplicate_of_idx ON public.ledger_entries USING btree (duplicate_of) WHERE (duplicate_of IS NOT NULL);
CREATE INDEX ledger_entries_project_category_idx ON public.ledger_entries USING btree (project_id, category_id);
CREATE INDEX ledger_entries_refund_of_idx ON public.ledger_entries USING btree (refund_of) WHERE (refund_of IS NOT NULL);
CREATE INDEX ledger_entries_review_queue_idx ON public.ledger_entries USING btree (project_id, category_confidence) WHERE (review_state = 'needs_review'::text);
CREATE INDEX ledger_entries_suspected_duplicate_idx ON public.ledger_entries USING btree (suspected_duplicate_of) WHERE (suspected_duplicate_of IS NOT NULL);
CREATE INDEX milestone_events_actor_idx ON public.milestone_events USING btree (actor_id) WHERE (actor_id IS NOT NULL);
CREATE INDEX milestone_events_org_created_idx ON public.milestone_events USING btree (org_id, created_at DESC);
CREATE INDEX milestone_events_partnership_type_idx ON public.milestone_events USING btree (partnership_id, event_type) WHERE (partnership_id IS NOT NULL);
CREATE INDEX milestone_events_subject_idx ON public.milestone_events USING btree (subject_type, subject_id) WHERE (subject_id IS NOT NULL);
CREATE INDEX idx_msa_agreements_agency ON public.msa_agreements USING btree (org_id);
CREATE INDEX idx_msa_agreements_partnership ON public.msa_agreements USING btree (partnership_id);
CREATE INDEX idx_notifications_created ON public.notifications USING btree (created_at DESC);
CREATE INDEX idx_notifications_read ON public.notifications USING btree (user_id, read);
CREATE INDEX idx_notifications_user ON public.notifications USING btree (user_id);
CREATE INDEX idx_onboarding_deployments_assignment ON public.onboarding_deployments USING btree (assignment_id);
CREATE INDEX idx_onboarding_deployments_org_id ON public.onboarding_deployments USING btree (org_id);
CREATE INDEX idx_onboarding_deployments_project ON public.onboarding_deployments USING btree (project_id);
CREATE INDEX idx_onboarding_pkg_docs_package ON public.onboarding_package_documents USING btree (package_id);
CREATE INDEX idx_onboarding_packages_org_id ON public.onboarding_packages USING btree (org_id);
CREATE INDEX idx_onboarding_packages_partnership ON public.onboarding_packages USING btree (partnership_id);
CREATE INDEX idx_onboarding_packages_project ON public.onboarding_packages USING btree (project_id);
CREATE UNIQUE INDEX org_invitations_one_live_per_email ON public.org_invitations USING btree (org_id, lower(email)) WHERE (status = 'pending'::text);
CREATE INDEX org_invitations_org_status_idx ON public.org_invitations USING btree (org_id, status);
CREATE INDEX idx_org_members_org_role ON public.org_members USING btree (org_id, role);
CREATE INDEX idx_org_members_user_org ON public.org_members USING btree (user_id, org_id);
CREATE INDEX idx_partner_access_requests_lead_org_id ON public.partner_access_requests USING btree (lead_org_id);
CREATE INDEX idx_partner_rfp_inbox_agency_id ON public.partner_rfp_inbox USING btree (lead_org_id);
CREATE INDEX idx_partner_rfp_inbox_created ON public.partner_rfp_inbox USING btree (created_at DESC);
CREATE INDEX idx_partner_rfp_inbox_invite_token ON public.partner_rfp_inbox USING btree (invite_token) WHERE (invite_token IS NOT NULL);
CREATE INDEX idx_partner_rfp_inbox_partner_id ON public.partner_rfp_inbox USING btree (vendor_org_id);
CREATE INDEX idx_partner_rfp_inbox_recipient_email ON public.partner_rfp_inbox USING btree (lower(TRIM(BOTH FROM recipient_email)));
CREATE INDEX idx_partner_rfp_inbox_unclaimed ON public.partner_rfp_inbox USING btree (recipient_email, claimed_at) WHERE (vendor_org_id IS NULL);
CREATE INDEX partner_rfp_inbox_rfp_line_id_idx ON public.partner_rfp_inbox USING btree (rfp_line_id);
CREATE INDEX partner_rfp_response_private_lead_org_id_idx ON public.partner_rfp_response_private USING btree (lead_org_id);
CREATE INDEX idx_partner_rfp_response_versions_lead_org_id ON public.partner_rfp_response_versions USING btree (lead_org_id);
CREATE INDEX idx_partner_rfp_response_versions_vendor_org_id ON public.partner_rfp_response_versions USING btree (vendor_org_id);
CREATE UNIQUE INDEX partner_rfp_response_versions_response_version_idx ON public.partner_rfp_response_versions USING btree (response_id, version_number);
CREATE INDEX idx_partner_rfp_responses_agency ON public.partner_rfp_responses USING btree (lead_org_id);
CREATE INDEX idx_partner_rfp_responses_inbox ON public.partner_rfp_responses USING btree (inbox_item_id);
CREATE INDEX idx_partner_rfp_responses_partner ON public.partner_rfp_responses USING btree (vendor_org_id);
CREATE INDEX idx_partner_rfp_responses_status ON public.partner_rfp_responses USING btree (status);
CREATE INDEX idx_partner_vouches_vendor_org_id ON public.partner_vouches USING btree (vendor_org_id);
CREATE INDEX partnership_owners_user_idx ON public.partnership_owners USING btree (user_id);
CREATE INDEX partnership_private_notes_lead_org_id_idx ON public.partnership_private_notes USING btree (lead_org_id);
CREATE INDEX partnership_private_reliability_lead_org_id_idx ON public.partnership_private_reliability USING btree (lead_org_id);
CREATE INDEX idx_partnerships_agency ON public.partnerships USING btree (lead_org_id);
CREATE INDEX idx_partnerships_nda_confirmed_at ON public.partnerships USING btree (nda_confirmed_at);
CREATE INDEX idx_partnerships_partner ON public.partnerships USING btree (vendor_org_id);
CREATE INDEX idx_partnerships_status ON public.partnerships USING btree (status);
CREATE INDEX idx_payment_milestones_partnership ON public.payment_milestones USING btree (partnership_id);
CREATE INDEX idx_payment_milestones_project ON public.payment_milestones USING btree (project_id);
CREATE INDEX idx_profiles_linked_agency ON public.profiles USING btree (linked_agency_id);
CREATE INDEX idx_profiles_role ON public.profiles USING btree (role);
CREATE INDEX idx_project_assignments_partnership ON public.project_assignments USING btree (partnership_id);
CREATE INDEX idx_project_assignments_project ON public.project_assignments USING btree (project_id);
CREATE INDEX idx_project_assignments_status ON public.project_assignments USING btree (status);
CREATE INDEX idx_project_documents_assignment ON public.project_documents USING btree (assignment_id);
CREATE INDEX idx_project_documents_project ON public.project_documents USING btree (project_id);
CREATE INDEX idx_project_documents_uploaded_by ON public.project_documents USING btree (uploaded_by);
CREATE UNIQUE INDEX project_leads_one_open_per_project ON public.project_leads USING btree (project_id) WHERE ((ended_at IS NULL) AND (role = 'lead'::text));
CREATE INDEX project_leads_project_started_idx ON public.project_leads USING btree (project_id, started_at DESC);
CREATE INDEX project_leads_user_idx ON public.project_leads USING btree (user_id) WHERE (user_id IS NOT NULL);
CREATE INDEX idx_project_messages_assignment ON public.project_messages USING btree (assignment_id);
CREATE INDEX idx_project_messages_parent ON public.project_messages USING btree (parent_id);
CREATE INDEX idx_project_messages_project ON public.project_messages USING btree (project_id);
CREATE INDEX idx_project_messages_sender ON public.project_messages USING btree (sender_id);
CREATE INDEX idx_projects_agency ON public.projects USING btree (org_id);
CREATE INDEX idx_projects_agency_id ON public.projects USING btree (org_id);
CREATE INDEX idx_projects_status ON public.projects USING btree (status);
CREATE INDEX projects_client_id_idx ON public.projects USING btree (client_id) WHERE (client_id IS NOT NULL);
CREATE INDEX idx_rfp_magic_tokens_agency ON public.rfp_magic_tokens USING btree (org_id);
CREATE INDEX idx_rfp_magic_tokens_token ON public.rfp_magic_tokens USING btree (token);
CREATE UNIQUE INDEX rfp_magic_tokens_agency_project_vendor_idx ON public.rfp_magic_tokens USING btree (org_id, project_id, vendor_email);
CREATE INDEX rfp_magic_tokens_attached_inbox_id_idx ON public.rfp_magic_tokens USING btree (attached_inbox_id);
CREATE INDEX rfp_magic_tokens_rfp_line_id_idx ON public.rfp_magic_tokens USING btree (rfp_line_id);
CREATE INDEX rfp_record_lines_lead_org_id_idx ON public.rfp_record_lines USING btree (lead_org_id);
CREATE INDEX rfp_records_lead_org_id_idx ON public.rfp_records USING btree (lead_org_id);
CREATE INDEX rfp_records_project_id_idx ON public.rfp_records USING btree (project_id);
CREATE INDEX source_documents_partnership_idx ON public.source_documents USING btree (partnership_id) WHERE (partnership_id IS NOT NULL);
CREATE INDEX source_documents_project_idx ON public.source_documents USING btree (project_id);
CREATE INDEX idx_usage_tracking_agency_id ON public.usage_tracking USING btree (org_id);
CREATE INDEX vendor_expertise_assignments_org_idx ON public.vendor_expertise_assignments USING btree (lead_org_id);
CREATE INDEX vendor_expertise_assignments_tag_idx ON public.vendor_expertise_assignments USING btree (tag_id);
ALTER TABLE public."agency_library_documents" ADD CONSTRAINT "agency_library_documents_client_id_fkey" FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL;
ALTER TABLE public."agency_library_documents" ADD CONSTRAINT "agency_library_documents_org_id_org_fkey" FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."agency_partner_invitations" ADD CONSTRAINT "agency_partner_invitations_lead_org_id_org_fkey" FOREIGN KEY (lead_org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."agency_partner_invitations" ADD CONSTRAINT "agency_partner_invitations_vendor_org_id_org_fkey" FOREIGN KEY (vendor_org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."assignment_agreements" ADD CONSTRAINT "assignment_agreements_assignment_id_fkey" FOREIGN KEY (assignment_id) REFERENCES project_assignments(id) ON DELETE CASCADE;
ALTER TABLE public."assignment_agreements" ADD CONSTRAINT "assignment_agreements_signed_by_fkey" FOREIGN KEY (signed_by) REFERENCES profiles(id) ON DELETE SET NULL;
ALTER TABLE public."bid_comparisons" ADD CONSTRAINT "bid_comparisons_org_id_org_fkey" FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."bid_decompositions" ADD CONSTRAINT "bid_decompositions_org_id_org_fkey" FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."bid_decompositions" ADD CONSTRAINT "bid_decompositions_response_id_fkey" FOREIGN KEY (response_id) REFERENCES partner_rfp_responses(id) ON DELETE CASCADE;
ALTER TABLE public."bid_evaluation_scores" ADD CONSTRAINT "bid_evaluation_scores_criterion_id_fkey" FOREIGN KEY (criterion_id) REFERENCES bid_scoring_criteria(id);
ALTER TABLE public."bid_evaluation_scores" ADD CONSTRAINT "bid_evaluation_scores_evaluation_id_fkey" FOREIGN KEY (evaluation_id) REFERENCES bid_evaluations(id) ON DELETE CASCADE;
ALTER TABLE public."bid_evaluations" ADD CONSTRAINT "bid_evaluations_org_id_org_fkey" FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."bid_evaluations" ADD CONSTRAINT "bid_evaluations_response_id_fkey" FOREIGN KEY (response_id) REFERENCES partner_rfp_responses(id) ON DELETE CASCADE;
ALTER TABLE public."bid_evaluations" ADD CONSTRAINT "bid_evaluations_template_id_fkey" FOREIGN KEY (template_id) REFERENCES bid_scoring_templates(id);
ALTER TABLE public."bid_scoring_criteria" ADD CONSTRAINT "bid_scoring_criteria_org_id_org_fkey" FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."bid_scoring_templates" ADD CONSTRAINT "bid_scoring_templates_org_id_org_fkey" FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."brief_interpretations" ADD CONSTRAINT "brief_interpretations_project_id_fkey" FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL;
ALTER TABLE public."brief_interpretations" ADD CONSTRAINT "brief_interpretations_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public."budget_category_merges" ADD CONSTRAINT "budget_category_merges_from_fkey" FOREIGN KEY (project_id, from_category_id) REFERENCES budget_project_categories(project_id, id);
ALTER TABLE public."budget_category_merges" ADD CONSTRAINT "budget_category_merges_into_fkey" FOREIGN KEY (project_id, into_category_id) REFERENCES budget_project_categories(project_id, id);
ALTER TABLE public."budget_category_merges" ADD CONSTRAINT "budget_category_merges_project_id_fkey" FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE;
ALTER TABLE public."budget_document_ingests" ADD CONSTRAINT "budget_document_ingests_document_fkey" FOREIGN KEY (project_id, document_id) REFERENCES source_documents(project_id, id);
ALTER TABLE public."budget_lines" ADD CONSTRAINT "budget_lines_category_fkey" FOREIGN KEY (project_id, category_id) REFERENCES budget_project_categories(project_id, id);
ALTER TABLE public."budget_lines" ADD CONSTRAINT "budget_lines_project_id_fkey" FOREIGN KEY (project_id) REFERENCES projects(id);
ALTER TABLE public."budget_project_categories" ADD CONSTRAINT "budget_project_categories_project_id_fkey" FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE;
ALTER TABLE public."budget_template_categories" ADD CONSTRAINT "budget_template_categories_org_id_fkey" FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."client_cash_flow" ADD CONSTRAINT "client_cash_flow_org_id_org_fkey" FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."client_cash_flow" ADD CONSTRAINT "client_cash_flow_project_id_fkey" FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE;
ALTER TABLE public."clients" ADD CONSTRAINT "clients_org_id_org_fkey" FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."delivery_review_private" ADD CONSTRAINT "delivery_review_private_org_id_fkey" FOREIGN KEY (org_id) REFERENCES organizations(id);
ALTER TABLE public."delivery_review_private" ADD CONSTRAINT "delivery_review_private_review_id_fkey" FOREIGN KEY (review_id) REFERENCES delivery_reviews(id) ON DELETE CASCADE;
ALTER TABLE public."delivery_review_scores" ADD CONSTRAINT "delivery_review_scores_criterion_id_fkey" FOREIGN KEY (criterion_id) REFERENCES bid_scoring_criteria(id);
ALTER TABLE public."delivery_review_scores" ADD CONSTRAINT "delivery_review_scores_review_id_fkey" FOREIGN KEY (review_id) REFERENCES delivery_reviews(id) ON DELETE CASCADE;
ALTER TABLE public."delivery_reviews" ADD CONSTRAINT "delivery_reviews_assignment_id_fkey" FOREIGN KEY (assignment_id) REFERENCES project_assignments(id);
ALTER TABLE public."delivery_reviews" ADD CONSTRAINT "delivery_reviews_org_id_org_fkey" FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."delivery_reviews" ADD CONSTRAINT "delivery_reviews_partnership_id_fkey" FOREIGN KEY (partnership_id) REFERENCES partnerships(id) ON DELETE CASCADE;
ALTER TABLE public."delivery_reviews" ADD CONSTRAINT "delivery_reviews_project_id_fkey" FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE;
ALTER TABLE public."delivery_reviews" ADD CONSTRAINT "delivery_reviews_response_id_fkey" FOREIGN KEY (response_id) REFERENCES partner_rfp_responses(id);
ALTER TABLE public."email_connections" ADD CONSTRAINT "email_connections_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public."invitation_requests" ADD CONSTRAINT "invitation_requests_vendor_org_id_org_fkey" FOREIGN KEY (vendor_org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."ledger_entries" ADD CONSTRAINT "ledger_entries_budget_line_fkey" FOREIGN KEY (project_id, budget_line_id) REFERENCES budget_lines(project_id, id);
ALTER TABLE public."ledger_entries" ADD CONSTRAINT "ledger_entries_category_fkey" FOREIGN KEY (project_id, category_id) REFERENCES budget_project_categories(project_id, id);
ALTER TABLE public."ledger_entries" ADD CONSTRAINT "ledger_entries_duplicate_of_fkey" FOREIGN KEY (project_id, duplicate_of) REFERENCES ledger_entries(project_id, id);
ALTER TABLE public."ledger_entries" ADD CONSTRAINT "ledger_entries_original_category_fkey" FOREIGN KEY (project_id, original_category_id) REFERENCES budget_project_categories(project_id, id);
ALTER TABLE public."ledger_entries" ADD CONSTRAINT "ledger_entries_project_id_fkey" FOREIGN KEY (project_id) REFERENCES projects(id);
ALTER TABLE public."ledger_entries" ADD CONSTRAINT "ledger_entries_refund_of_fkey" FOREIGN KEY (project_id, refund_of) REFERENCES ledger_entries(project_id, id);
ALTER TABLE public."ledger_entries" ADD CONSTRAINT "ledger_entries_source_document_fkey" FOREIGN KEY (project_id, source_document_id) REFERENCES source_documents(project_id, id);
ALTER TABLE public."ledger_entries" ADD CONSTRAINT "ledger_entries_suspected_duplicate_fkey" FOREIGN KEY (project_id, suspected_duplicate_of) REFERENCES ledger_entries(project_id, id);
ALTER TABLE public."milestone_events" ADD CONSTRAINT "milestone_events_actor_id_fkey" FOREIGN KEY (actor_id) REFERENCES profiles(id) ON DELETE SET NULL;
ALTER TABLE public."milestone_events" ADD CONSTRAINT "milestone_events_org_id_org_fkey" FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."milestone_events" ADD CONSTRAINT "milestone_events_partnership_id_fkey" FOREIGN KEY (partnership_id) REFERENCES partnerships(id) ON DELETE SET NULL;
ALTER TABLE public."milestone_events" ADD CONSTRAINT "milestone_events_vendor_org_id_org_fkey" FOREIGN KEY (vendor_org_id) REFERENCES organizations(id) ON DELETE SET NULL;
ALTER TABLE public."msa_agreements" ADD CONSTRAINT "msa_agreements_org_id_org_fkey" FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."msa_agreements" ADD CONSTRAINT "msa_agreements_partnership_id_fkey" FOREIGN KEY (partnership_id) REFERENCES partnerships(id) ON DELETE CASCADE;
ALTER TABLE public."notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE public."onboarding_deployments" ADD CONSTRAINT "onboarding_deployments_assignment_id_fkey" FOREIGN KEY (assignment_id) REFERENCES project_assignments(id) ON DELETE CASCADE;
ALTER TABLE public."onboarding_deployments" ADD CONSTRAINT "onboarding_deployments_org_id_org_fkey" FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."onboarding_deployments" ADD CONSTRAINT "onboarding_deployments_project_id_fkey" FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE;
ALTER TABLE public."onboarding_package_documents" ADD CONSTRAINT "onboarding_package_documents_library_document_id_fkey" FOREIGN KEY (library_document_id) REFERENCES agency_library_documents(id) ON DELETE SET NULL;
ALTER TABLE public."onboarding_package_documents" ADD CONSTRAINT "onboarding_package_documents_package_id_fkey" FOREIGN KEY (package_id) REFERENCES onboarding_packages(id) ON DELETE CASCADE;
ALTER TABLE public."onboarding_packages" ADD CONSTRAINT "onboarding_packages_org_id_org_fkey" FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."onboarding_packages" ADD CONSTRAINT "onboarding_packages_partnership_id_fkey" FOREIGN KEY (partnership_id) REFERENCES partnerships(id) ON DELETE CASCADE;
ALTER TABLE public."onboarding_packages" ADD CONSTRAINT "onboarding_packages_project_id_fkey" FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE;
ALTER TABLE public."org_invitations" ADD CONSTRAINT "org_invitations_accepted_by_fkey" FOREIGN KEY (accepted_by) REFERENCES profiles(id) ON DELETE SET NULL;
ALTER TABLE public."org_invitations" ADD CONSTRAINT "org_invitations_invited_by_fkey" FOREIGN KEY (invited_by) REFERENCES profiles(id) ON DELETE SET NULL;
ALTER TABLE public."org_invitations" ADD CONSTRAINT "org_invitations_org_id_fkey" FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."org_members" ADD CONSTRAINT "org_members_invited_by_fkey" FOREIGN KEY (invited_by) REFERENCES profiles(id) ON DELETE SET NULL;
ALTER TABLE public."org_members" ADD CONSTRAINT "org_members_org_id_fkey" FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."org_members" ADD CONSTRAINT "org_members_user_id_fkey" FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE public."organizations" ADD CONSTRAINT "organizations_primary_contact_user_id_fkey" FOREIGN KEY (primary_contact_user_id) REFERENCES profiles(id) ON DELETE SET NULL;
ALTER TABLE public."partner_access_requests" ADD CONSTRAINT "partner_access_requests_lead_org_id_org_fkey" FOREIGN KEY (lead_org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."partner_access_requests" ADD CONSTRAINT "partner_access_requests_vendor_org_id_org_fkey" FOREIGN KEY (vendor_org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."partner_rfp_inbox" ADD CONSTRAINT "partner_rfp_inbox_lead_org_id_org_fkey" FOREIGN KEY (lead_org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."partner_rfp_inbox" ADD CONSTRAINT "partner_rfp_inbox_partnership_id_fkey" FOREIGN KEY (partnership_id) REFERENCES partnerships(id) ON DELETE SET NULL;
ALTER TABLE public."partner_rfp_inbox" ADD CONSTRAINT "partner_rfp_inbox_project_id_fkey" FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL;
ALTER TABLE public."partner_rfp_inbox" ADD CONSTRAINT "partner_rfp_inbox_rfp_line_id_fkey" FOREIGN KEY (rfp_line_id) REFERENCES rfp_record_lines(id);
ALTER TABLE public."partner_rfp_inbox" ADD CONSTRAINT "partner_rfp_inbox_vendor_org_id_org_fkey" FOREIGN KEY (vendor_org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."partner_rfp_response_private" ADD CONSTRAINT "partner_rfp_response_private_lead_org_id_fkey" FOREIGN KEY (lead_org_id) REFERENCES organizations(id);
ALTER TABLE public."partner_rfp_response_private" ADD CONSTRAINT "partner_rfp_response_private_response_id_fkey" FOREIGN KEY (response_id) REFERENCES partner_rfp_responses(id) ON DELETE CASCADE;
ALTER TABLE public."partner_rfp_response_versions" ADD CONSTRAINT "partner_rfp_response_versions_lead_org_id_org_fkey" FOREIGN KEY (lead_org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."partner_rfp_response_versions" ADD CONSTRAINT "partner_rfp_response_versions_response_id_fkey" FOREIGN KEY (response_id) REFERENCES partner_rfp_responses(id) ON DELETE CASCADE;
ALTER TABLE public."partner_rfp_response_versions" ADD CONSTRAINT "partner_rfp_response_versions_vendor_org_id_org_fkey" FOREIGN KEY (vendor_org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."partner_rfp_responses" ADD CONSTRAINT "partner_rfp_responses_inbox_item_id_fkey" FOREIGN KEY (inbox_item_id) REFERENCES partner_rfp_inbox(id) ON DELETE CASCADE;
ALTER TABLE public."partner_rfp_responses" ADD CONSTRAINT "partner_rfp_responses_lead_org_id_org_fkey" FOREIGN KEY (lead_org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."partner_rfp_responses" ADD CONSTRAINT "partner_rfp_responses_vendor_org_id_org_fkey" FOREIGN KEY (vendor_org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."partner_status_updates" ADD CONSTRAINT "partner_status_updates_partnership_id_fkey" FOREIGN KEY (partnership_id) REFERENCES partnerships(id) ON DELETE CASCADE;
ALTER TABLE public."partner_status_updates" ADD CONSTRAINT "partner_status_updates_project_assignment_id_fkey" FOREIGN KEY (project_assignment_id) REFERENCES project_assignments(id) ON DELETE CASCADE;
ALTER TABLE public."partner_status_updates" ADD CONSTRAINT "partner_status_updates_project_id_fkey" FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE;
ALTER TABLE public."partner_vouches" ADD CONSTRAINT "partner_vouches_lead_org_id_org_fkey" FOREIGN KEY (lead_org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."partner_vouches" ADD CONSTRAINT "partner_vouches_vendor_org_id_org_fkey" FOREIGN KEY (vendor_org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."partnership_owners" ADD CONSTRAINT "partnership_owners_added_by_fkey" FOREIGN KEY (added_by) REFERENCES profiles(id) ON DELETE SET NULL;
ALTER TABLE public."partnership_owners" ADD CONSTRAINT "partnership_owners_partnership_id_fkey" FOREIGN KEY (partnership_id) REFERENCES partnerships(id) ON DELETE CASCADE;
ALTER TABLE public."partnership_owners" ADD CONSTRAINT "partnership_owners_user_id_fkey" FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE public."partnership_private_notes" ADD CONSTRAINT "partnership_private_notes_lead_org_id_fkey" FOREIGN KEY (lead_org_id) REFERENCES organizations(id);
ALTER TABLE public."partnership_private_notes" ADD CONSTRAINT "partnership_private_notes_partnership_id_fkey" FOREIGN KEY (partnership_id) REFERENCES partnerships(id) ON DELETE CASCADE;
ALTER TABLE public."partnership_private_reliability" ADD CONSTRAINT "partnership_private_reliability_lead_org_id_fkey" FOREIGN KEY (lead_org_id) REFERENCES organizations(id);
ALTER TABLE public."partnership_private_reliability" ADD CONSTRAINT "partnership_private_reliability_partnership_id_fkey" FOREIGN KEY (partnership_id) REFERENCES partnerships(id) ON DELETE CASCADE;
ALTER TABLE public."partnership_profile_context" ADD CONSTRAINT "partnership_profile_context_partnership_id_fkey" FOREIGN KEY (partnership_id) REFERENCES partnerships(id) ON DELETE CASCADE;
ALTER TABLE public."partnership_profile_context" ADD CONSTRAINT "partnership_profile_context_user_id_fkey" FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE public."partnerships" ADD CONSTRAINT "partnerships_lead_org_id_org_fkey" FOREIGN KEY (lead_org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."partnerships" ADD CONSTRAINT "partnerships_msa_confirmed_by_fkey" FOREIGN KEY (msa_confirmed_by) REFERENCES auth.users(id);
ALTER TABLE public."partnerships" ADD CONSTRAINT "partnerships_nda_confirmed_by_fkey" FOREIGN KEY (nda_confirmed_by) REFERENCES profiles(id) ON DELETE SET NULL;
ALTER TABLE public."partnerships" ADD CONSTRAINT "partnerships_vendor_org_id_org_fkey" FOREIGN KEY (vendor_org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."payment_milestones" ADD CONSTRAINT "payment_milestones_partnership_id_fkey" FOREIGN KEY (partnership_id) REFERENCES partnerships(id) ON DELETE CASCADE;
ALTER TABLE public."payment_milestones" ADD CONSTRAINT "payment_milestones_project_id_fkey" FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE;
ALTER TABLE public."payment_milestones" ADD CONSTRAINT "payment_milestones_response_id_fkey" FOREIGN KEY (response_id) REFERENCES partner_rfp_responses(id) ON DELETE SET NULL;
ALTER TABLE public."profiles" ADD CONSTRAINT "profiles_active_org_id_fkey" FOREIGN KEY (active_org_id) REFERENCES organizations(id) ON DELETE SET NULL;
ALTER TABLE public."profiles" ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public."profiles" ADD CONSTRAINT "profiles_linked_agency_id_fkey" FOREIGN KEY (linked_agency_id) REFERENCES profiles(id) ON DELETE SET NULL;
ALTER TABLE public."project_assignments" ADD CONSTRAINT "project_assignments_partnership_id_fkey" FOREIGN KEY (partnership_id) REFERENCES partnerships(id) ON DELETE CASCADE;
ALTER TABLE public."project_assignments" ADD CONSTRAINT "project_assignments_project_id_fkey" FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE;
ALTER TABLE public."project_documents" ADD CONSTRAINT "project_documents_assignment_id_fkey" FOREIGN KEY (assignment_id) REFERENCES project_assignments(id) ON DELETE CASCADE;
ALTER TABLE public."project_documents" ADD CONSTRAINT "project_documents_project_id_fkey" FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE;
ALTER TABLE public."project_documents" ADD CONSTRAINT "project_documents_uploaded_by_fkey" FOREIGN KEY (uploaded_by) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE public."project_leads" ADD CONSTRAINT "project_leads_project_id_fkey" FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE;
ALTER TABLE public."project_leads" ADD CONSTRAINT "project_leads_user_id_fkey" FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE SET NULL;
ALTER TABLE public."project_messages" ADD CONSTRAINT "project_messages_assignment_id_fkey" FOREIGN KEY (assignment_id) REFERENCES project_assignments(id) ON DELETE CASCADE;
ALTER TABLE public."project_messages" ADD CONSTRAINT "project_messages_parent_id_fkey" FOREIGN KEY (parent_id) REFERENCES project_messages(id) ON DELETE CASCADE;
ALTER TABLE public."project_messages" ADD CONSTRAINT "project_messages_project_id_fkey" FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE;
ALTER TABLE public."project_messages" ADD CONSTRAINT "project_messages_sender_id_fkey" FOREIGN KEY (sender_id) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE public."projects" ADD CONSTRAINT "projects_client_id_fkey" FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL;
ALTER TABLE public."projects" ADD CONSTRAINT "projects_org_id_org_fkey" FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."rfp_magic_tokens" ADD CONSTRAINT "rfp_magic_tokens_attached_inbox_id_fkey" FOREIGN KEY (attached_inbox_id) REFERENCES partner_rfp_inbox(id) ON DELETE SET NULL;
ALTER TABLE public."rfp_magic_tokens" ADD CONSTRAINT "rfp_magic_tokens_org_id_org_fkey" FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."rfp_magic_tokens" ADD CONSTRAINT "rfp_magic_tokens_project_id_fkey" FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE;
ALTER TABLE public."rfp_magic_tokens" ADD CONSTRAINT "rfp_magic_tokens_rfp_line_id_fkey" FOREIGN KEY (rfp_line_id) REFERENCES rfp_record_lines(id);
ALTER TABLE public."rfp_record_lines" ADD CONSTRAINT "rfp_record_lines_rfp_id_fkey" FOREIGN KEY (rfp_id) REFERENCES rfp_records(id) ON DELETE CASCADE;
ALTER TABLE public."rfp_records" ADD CONSTRAINT "rfp_records_created_by_fkey" FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public."rfp_records" ADD CONSTRAINT "rfp_records_lead_org_id_fkey" FOREIGN KEY (lead_org_id) REFERENCES organizations(id);
ALTER TABLE public."rfp_records" ADD CONSTRAINT "rfp_records_project_id_fkey" FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL;
ALTER TABLE public."source_documents" ADD CONSTRAINT "source_documents_partnership_id_fkey" FOREIGN KEY (partnership_id) REFERENCES partnerships(id);
ALTER TABLE public."source_documents" ADD CONSTRAINT "source_documents_project_id_fkey" FOREIGN KEY (project_id) REFERENCES projects(id);
ALTER TABLE public."usage_tracking" ADD CONSTRAINT "usage_tracking_org_id_org_fkey" FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."vendor_expertise_assignments" ADD CONSTRAINT "vendor_expertise_assignments_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE SET NULL;
ALTER TABLE public."vendor_expertise_assignments" ADD CONSTRAINT "vendor_expertise_assignments_lead_org_id_fkey" FOREIGN KEY (lead_org_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE public."vendor_expertise_assignments" ADD CONSTRAINT "vendor_expertise_assignments_partnership_id_fkey" FOREIGN KEY (partnership_id) REFERENCES partnerships(id) ON DELETE CASCADE;
ALTER TABLE public."vendor_expertise_assignments" ADD CONSTRAINT "vendor_expertise_assignments_tag_fkey" FOREIGN KEY (tag_id, lead_org_id) REFERENCES vendor_expertise_tags(id, lead_org_id);
ALTER TABLE public."vendor_expertise_tags" ADD CONSTRAINT "vendor_expertise_tags_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE SET NULL;
ALTER TABLE public."vendor_expertise_tags" ADD CONSTRAINT "vendor_expertise_tags_lead_org_id_fkey" FOREIGN KEY (lead_org_id) REFERENCES organizations(id) ON DELETE CASCADE;
CREATE OR REPLACE FUNCTION public.accept_org_invitation(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid     uuid := auth.uid();
  v_email   text := public.current_user_email();
  v_inv     public.org_invitations%ROWTYPE;
  v_orgname text;
  v_joined  boolean;
BEGIN
  -- No session, no accept. Checked before the row is read so that an
  -- anonymous caller learns nothing about the token either way.
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'You must be signed in to accept an invitation.'
      USING ERRCODE = 'LG002';
  END IF;

  -- FOR UPDATE: two clicks on the same link land here concurrently often
  -- enough to matter, and the second must wait for the first rather than
  -- read a stale 'pending' and duplicate the work.
  SELECT * INTO v_inv
  FROM public.org_invitations
  WHERE token = p_token
  FOR UPDATE;

  -- ONE ERROR FOR TWO CONDITIONS, ON PURPOSE. "No such token" and "that
  -- token is not addressed to you" are the same refusal with the same
  -- message and the same SQLSTATE. Splitting them would let a caller
  -- holding a guessed token confirm that SOME address was invited, and
  -- a caller holding a real token confirm whose it is.
  IF NOT FOUND
     OR v_email IS NULL
     OR v_inv.email IS NULL
     OR lower(btrim(v_inv.email)) <> lower(btrim(v_email)) THEN
    RAISE EXCEPTION 'That invitation could not be found.'
      USING ERRCODE = 'LG001';
  END IF;

  -- Expiry BEFORE status, so a lapsed invitation says "expired" rather
  -- than the vaguer "no longer pending".
  --
  -- THERE IS NO status = 'expired' STAMP HERE, AND THAT IS DELIBERATE.
  --
  -- An earlier draft of this file wrote one immediately before the RAISE.
  -- It could never have persisted: PostgREST wraps every RPC call in one
  -- transaction and an exception aborts it, so the UPDATE would have been
  -- rolled back with the RAISE every single time. A statement that reads
  -- as working and provably never runs to completion is worse than no
  -- statement - it is the same class as the 42P01 branch in
  -- lib/milestone-events.ts, which was dead for its entire working life
  -- while looking like a live guard, and which cost a real investigation
  -- to discover.
  --
  -- THE RAISE STAYS EXACTLY AS IT IS. Returning a status code instead
  -- would let the stamp persist, and that trade is the wrong way round: a
  -- raise fails LOUDLY, a returned code fails silently the moment one
  -- caller forgets to check it.
  --
  -- THE ONLY DURABLE EXPIRY WRITER IN THIS PRODUCT is the create route's
  -- pre-insert sweep, app/api/org/invitations/route.ts, which stamps any
  -- lapsed pending row for that (org_id, lower(email)) before inserting a
  -- replacement. It commits because nothing raises after it. It is also
  -- the only moment a stale pending row is ever FELT: such a row costs
  -- nobody anything until it blocks a re-invite through
  -- org_invitations_one_live_per_email.
  --
  -- So status stays 'pending' on disk for a lapsed invitation until
  -- somebody re-invites that address. The team page reads expires_at and
  -- renders "Lapsed" rather than trusting the column, so the interface
  -- does not repeat the omission.
  IF v_inv.expires_at <= now() THEN
    RAISE EXCEPTION 'That invitation has expired. Ask for a new one.'
      USING ERRCODE = 'LG004';
  END IF;

  IF v_inv.status <> 'pending' THEN
    RAISE EXCEPTION 'That invitation is no longer open.'
      USING ERRCODE = 'LG003';
  END IF;

  -- THE MEMBERSHIP.
  --
  -- EVERY VALUE EXCEPT user_id COMES OFF THE INVITATION ROW. org_id is
  -- read from v_inv and never from a parameter: sixteen accounts in this
  -- database have organizations.id EQUAL TO profiles.id from the 079
  -- backfill, so an org id taken from a user-supplied value is valid for
  -- those sixteen and garbage for everyone else, which is exactly why
  -- that whole defect class stayed invisible. user_id is auth.uid() and
  -- nothing else.
  --
  -- role is COPIED VERBATIM. org_members.role carries the identical
  -- CHECK (role IN ('owner','admin','member')) that org_invitations.role
  -- does, so a value that got into the invitation already passed it.
  -- Any narrower list written here would be a guess at an unmade ruling.
  --
  -- ON CONFLICT DO NOTHING against the named unique constraint, so that
  -- accepting twice - a double click, a retried request, a link opened
  -- in two tabs - is idempotent and returns the same object rather than
  -- a raw 23505 the invitee cannot act on.
  INSERT INTO public.org_members (org_id, user_id, role, invited_by)
  VALUES (v_inv.org_id, v_uid, v_inv.role, v_inv.invited_by)
  ON CONFLICT ON CONSTRAINT org_members_org_user_unique DO NOTHING;

  v_joined := FOUND;

  UPDATE public.org_invitations
     SET status      = 'accepted',
         accepted_by = v_uid,
         accepted_at = now(),
         updated_at  = now()
   WHERE id = v_inv.id;

  -- profiles.active_org_id IS INITIALIZED HERE, AND ONLY IF IT IS NULL.
  --
  -- 089 SET NOTHING HERE AND SAID SO. What changed is that migration 090
  -- added the column, so there is now a difference between "this person
  -- has never chosen" (NULL) and "this person has chosen" (a value). The
  -- reasoning 089 wrote in this spot is unchanged and still governs the
  -- second case:
  --
  --   This is the first true multi-membership in the product's life.
  --   Repointing somebody's acting organization because they accepted an
  --   invitation would mean the next project, RFP or partnership they
  --   create is filed under a company they did not choose to be acting
  --   as - which is the precise misattribution lib/acting-org.ts's
  --   resolveActingOrgId() exists to prevent.
  --
  -- SET-IF-NULL IS NOT A SWITCH. It is the first answer to a question the
  -- user has never been asked. WHERE active_org_id IS NULL is the whole
  -- of the difference: an existing value is a choice somebody made and
  -- this function does not get to overrule it.
  --
  -- WHY IT IS SET AT ALL. Without it the accepter has two memberships and
  -- no hint, resolveActingOrgId() returns "ambiguous", and every singular
  -- acting-org WRITE path in the product refuses them - with reads still
  -- working, because 079 built every read as IN (SELECT
  -- current_user_org_ids()). An account that can read everything and
  -- write nothing, with no error that explains why, is worse than a
  -- default that can be changed in one click from the sidebar.
  --
  -- WHY THE INVITING ORGANIZATION AND NOT THEIR OWN. The organization
  -- handle_new_user() minted for them is an artefact of signing up, not a
  -- company they chose; the one on this invitation is the company that
  -- asked for them by name. If that is wrong for them, the switcher is
  -- one click and this write never happens again.
  --
  -- v_inv.org_id, NEVER A PARAMETER. Same rule as the INSERT above.
  UPDATE public.profiles
     SET active_org_id = v_inv.org_id
   WHERE id = v_uid
     AND active_org_id IS NULL;

  SELECT o.name INTO v_orgname
  FROM public.organizations o
  WHERE o.id = v_inv.org_id;

  RETURN jsonb_build_object(
    'invitation_id',  v_inv.id,
    'org_id',         v_inv.org_id,
    'org_name',       v_orgname,
    'role',           v_inv.role,
    'already_member', NOT v_joined
  );
END;
$function$;
REVOKE ALL ON FUNCTION public."accept_org_invitation"(p_token text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."accept_org_invitation"(p_token text) TO authenticated;
GRANT EXECUTE ON FUNCTION public."accept_org_invitation"(p_token text) TO service_role;
CREATE OR REPLACE FUNCTION public.assignment_agreements_write_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_allow    CONSTANT text[] := ARRAY['status', 'signed_at', 'signed_by', 'updated_at'];
  v_lead_new uuid;
  v_lead_old uuid;
  v_off      text;
BEGIN
  IF auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  SELECT pr.org_id INTO v_lead_new
    FROM public.project_assignments pa JOIN public.projects pr ON pr.id = pa.project_id
   WHERE pa.id = NEW.assignment_id;
  IF TG_OP = 'UPDATE' THEN
    SELECT pr.org_id INTO v_lead_old
      FROM public.project_assignments pa JOIN public.projects pr ON pr.id = pa.project_id
     WHERE pa.id = OLD.assignment_id;
  END IF;

  -- The agency (a member of the project's organization before and after).
  IF coalesce(v_lead_new IN (SELECT public.current_user_org_ids()), false)
     AND (TG_OP = 'INSERT' OR coalesce(v_lead_old IN (SELECT public.current_user_org_ids()), false)) THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.status IS NULL OR NEW.status NOT IN ('pending', 'sent') OR NEW.signed_at IS NOT NULL OR NEW.signed_by IS NOT NULL THEN
        RAISE EXCEPTION 'An agency creates an agreement as pending or sent, unsigned.'
          USING ERRCODE = '42501',
                DETAIL  = 'Only the vendor signs, and the database stamps the signature (migration 122, rulings 15 and 16).';
      END IF;
      RETURN NEW;
    END IF;
    -- Ruling 17 (a): a re-deploy (or any agency write) never moves a signed agreement.
    IF OLD.status = 'signed' AND NEW.status IS DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION 'This agreement is signed, so it cannot be sent again.'
        USING ERRCODE = '42501',
              DETAIL  = 'A signed agreement keeps its status and signature (migration 122, ruling 17).';
    END IF;
    -- Ruling 16 (b): the agency sets only pending or sent.
    IF NEW.status IS DISTINCT FROM OLD.status AND (NEW.status IS NULL OR NEW.status NOT IN ('pending', 'sent')) THEN
      RAISE EXCEPTION 'An agency can set an agreement only to pending or sent, not %.', coalesce(NEW.status, 'NULL')
        USING ERRCODE = '42501',
              DETAIL  = 'Viewed, signed and declined are the vendor''s (migration 122, ruling 16).';
    END IF;
    IF NEW.signed_at IS DISTINCT FROM OLD.signed_at OR NEW.signed_by IS DISTINCT FROM OLD.signed_by THEN
      RAISE EXCEPTION 'An agency cannot change an agreement''s signature.'
        USING ERRCODE = '42501',
              DETAIL  = 'signed_at and signed_by are stamped by the database when the vendor signs (migration 122, ruling 15).';
    END IF;
    RETURN NEW;
  END IF;

  -- Everyone else is a vendor session here.
  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'A vendor cannot create an agreement.'
      USING ERRCODE = '42501',
            DETAIL  = 'Agreements are deployed by the lead agency (migration 122).';
  END IF;

  SELECT o.key INTO v_off
    FROM jsonb_each(to_jsonb(OLD) - v_allow) o
    LEFT JOIN jsonb_each(to_jsonb(NEW) - v_allow) n ON n.key = o.key
   WHERE n.value IS DISTINCT FROM o.value
   ORDER BY o.key
   LIMIT 1;
  IF v_off IS NOT NULL THEN
    RAISE EXCEPTION 'A vendor cannot change assignment_agreements.%.', v_off
      USING ERRCODE = '42501',
            DETAIL  = 'A vendor may change only status, signed_at, signed_by and updated_at (migration 122, ruling 14).';
  END IF;

  -- Ruling 15: sent or viewed -> viewed, signed or declined. Signed and declined are final.
  IF OLD.status IS NULL OR OLD.status NOT IN ('sent', 'viewed')
     OR NEW.status IS NULL OR NEW.status NOT IN ('viewed', 'signed', 'declined') THEN
    RAISE EXCEPTION 'A vendor cannot move an agreement from % to %.', coalesce(OLD.status, 'NULL'), coalesce(NEW.status, 'NULL')
      USING ERRCODE = '42501',
            DETAIL  = 'A vendor views, signs or declines a sent agreement; signed and declined are final (migration 122, ruling 15).';
  END IF;

  IF NEW.status = 'signed' THEN
    -- The database's clock and the caller's identity, whatever the request sent.
    NEW.signed_at := now();
    NEW.signed_by := auth.uid();
  ELSIF NEW.signed_at IS DISTINCT FROM OLD.signed_at OR NEW.signed_by IS DISTINCT FROM OLD.signed_by THEN
    RAISE EXCEPTION 'A vendor sets the signature only by signing.'
      USING ERRCODE = '42501',
            DETAIL  = 'signed_at and signed_by are stamped by the database on the move to signed (migration 122, ruling 15).';
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."assignment_agreements_write_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."assignment_agreements_write_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.budget_archive_project_documents(p_project_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_n integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.projects pr
    WHERE pr.id = p_project_id
      AND pr.org_id IN (SELECT public.current_user_org_ids())
  ) THEN
    RAISE EXCEPTION 'budget_archive_project_documents: project % is not visible to the caller as its agency', p_project_id
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.source_documents
     SET archived_at = now()
   WHERE project_id = p_project_id
     AND archived_at IS NULL;

  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$function$;
REVOKE ALL ON FUNCTION public."budget_archive_project_documents"(p_project_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."budget_archive_project_documents"(p_project_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public."budget_archive_project_documents"(p_project_id uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.budget_category_merges_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.project_id::text, 103));

  IF EXISTS (
    SELECT 1 FROM public.budget_category_merges m
    WHERE m.from_category_id = NEW.into_category_id
  ) THEN
    RAISE EXCEPTION 'category % has itself been merged away and cannot receive a merge', NEW.into_category_id
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."budget_category_merges_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."budget_category_merges_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.budget_copy_template_to_project(p_project_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_org    uuid;
  v_copied integer;
BEGIN
  SELECT pr.org_id INTO v_org
  FROM public.projects pr
  WHERE pr.id = p_project_id
    AND pr.org_id IN (SELECT public.current_user_org_ids());

  IF v_org IS NULL THEN
    RAISE EXCEPTION 'budget_copy_template_to_project: project % is not visible to the caller as its agency', p_project_id
      USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_project_id::text, 1036));

  IF EXISTS (SELECT 1 FROM public.budget_project_categories c WHERE c.project_id = p_project_id) THEN
    RAISE EXCEPTION 'budget_copy_template_to_project: project % already has a chart of accounts', p_project_id
      USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.budget_project_categories (project_id, name, fee_or_cost)
  SELECT p_project_id, t.name, t.fee_or_cost
  FROM public.budget_template_categories t
  WHERE t.org_id = v_org
    AND t.archived_at IS NULL
  ORDER BY t.created_at, t.id;

  GET DIAGNOSTICS v_copied = ROW_COUNT;
  RETURN v_copied;
END;
$function$;
REVOKE ALL ON FUNCTION public."budget_copy_template_to_project"(p_project_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."budget_copy_template_to_project"(p_project_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public."budget_copy_template_to_project"(p_project_id uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.budget_document_ingests_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_kind text;
  v_side text;
  v_path text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'queued' OR NEW.attempts <> 0 OR NEW.error_code IS NOT NULL
       OR NEW.pages_total IS NOT NULL OR NEW.pages_failed IS NOT NULL OR NEW.entries_found IS NOT NULL THEN
      RAISE EXCEPTION 'a new ingest is queued, with no attempts, counts or error'
        USING ERRCODE = '23514', DETAIL = 'Migration 123.';
    END IF;
    IF NEW.uploaded_by IS NOT NULL AND NEW.uploaded_by IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'uploaded_by is the caller'
        USING ERRCODE = '23514', DETAIL = 'Migration 123.';
    END IF;
    NEW.uploaded_by := auth.uid();

    SELECT sd.kind, sd.uploader_side, sd.blob_path INTO v_kind, v_side, v_path
      FROM public.source_documents sd
     WHERE sd.project_id = NEW.project_id AND sd.id = NEW.document_id;
    IF v_kind IS NULL THEN
      RAISE EXCEPTION 'the ingest names no document of this project that the caller can see'
        USING ERRCODE = '23514', DETAIL = 'Migration 123.';
    END IF;
    -- Phase 1 reads agency files only. The stored path carries the same hash (ruling 8 shape).
    IF v_kind <> 'file' OR v_side <> 'agency'
       OR v_path IS NULL OR v_path NOT LIKE ('%/' || NEW.content_sha256 || '.%') THEN
      RAISE EXCEPTION 'an ingest is for an agency file document whose stored path carries this hash'
        USING ERRCODE = '23514', DETAIL = 'Migration 123, phase 1 is agency-only.';
    END IF;
    NEW.created_at := now();
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  IF NEW.document_id IS DISTINCT FROM OLD.document_id OR NEW.project_id IS DISTINCT FROM OLD.project_id
     OR NEW.content_sha256 IS DISTINCT FROM OLD.content_sha256 OR NEW.content_type IS DISTINCT FROM OLD.content_type
     OR NEW.byte_size IS DISTINCT FROM OLD.byte_size OR NEW.uploaded_by IS DISTINCT FROM OLD.uploaded_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'an ingest''s document, project, hash, type, size, uploader and created_at are immutable'
      USING ERRCODE = '23514', DETAIL = 'Migration 123.';
  END IF;

  IF NEW.state = 'extracting' AND (OLD.state <> 'extracting' OR NEW.attempts IS DISTINCT FROM OLD.attempts) THEN
    -- A claim: from queued or failed, or a reclaim of an extraction stale for ten minutes.
    IF NOT (OLD.state IN ('queued', 'failed')
            OR (OLD.state = 'extracting' AND OLD.updated_at < now() - interval '10 minutes')) THEN
      RAISE EXCEPTION 'an extraction can start only from queued or failed (or a stale extraction), not %', OLD.state
        USING ERRCODE = '23514', DETAIL = 'Migration 123, ruling 1.';
    END IF;
    IF OLD.attempts >= 5 THEN
      RAISE EXCEPTION 'this document has been tried % times; enter its receipts by hand', OLD.attempts
        USING ERRCODE = '23514', DETAIL = 'Migration 123.';
    END IF;
    -- Never extract twice into the ledger.
    IF EXISTS (SELECT 1 FROM public.ledger_entries le
                WHERE le.project_id = NEW.project_id AND le.source_document_id = NEW.document_id) THEN
      RAISE EXCEPTION 'this document already has ledger entries; it is not extracted again'
        USING ERRCODE = '23514', DETAIL = 'Migration 123.';
    END IF;
    NEW.attempts      := OLD.attempts + 1;
    NEW.error_code    := NULL;
    NEW.pages_total   := NULL;
    NEW.pages_failed  := NULL;
    NEW.entries_found := NULL;
  ELSIF NEW.state IS DISTINCT FROM OLD.state THEN
    IF NOT (OLD.state = 'extracting' AND NEW.state IN ('extracted', 'partial', 'failed')) THEN
      RAISE EXCEPTION 'an ingest cannot move from % to %', OLD.state, NEW.state
        USING ERRCODE = '23514', DETAIL = 'Migration 123, ruling 1.';
    END IF;
    IF NEW.attempts IS DISTINCT FROM OLD.attempts THEN
      RAISE EXCEPTION 'attempts is counted by the guard'
        USING ERRCODE = '23514', DETAIL = 'Migration 123.';
    END IF;
  ELSIF NEW.error_code IS DISTINCT FROM OLD.error_code OR NEW.pages_total IS DISTINCT FROM OLD.pages_total
        OR NEW.pages_failed IS DISTINCT FROM OLD.pages_failed OR NEW.entries_found IS DISTINCT FROM OLD.entries_found
        OR NEW.attempts IS DISTINCT FROM OLD.attempts THEN
    RAISE EXCEPTION 'an ingest''s result is written only when its state changes'
      USING ERRCODE = '23514', DETAIL = 'Migration 123.';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."budget_document_ingests_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."budget_document_ingests_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.budget_feeder_register_document(p_project_id uuid, p_document_id uuid, p_file_name text, p_blob_path text, p_sha256 text, p_content_type text, p_byte_size integer)
 RETURNS TABLE(r_document_id uuid, r_created boolean)
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_existing uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.projects pr
                  WHERE pr.id = p_project_id
                    AND pr.org_id IN (SELECT public.current_user_entitled_lead_org_ids())) THEN
    RAISE EXCEPTION 'budget_feeder_register_document: project % is not the caller''s paid lead agency''s', p_project_id
      USING ERRCODE = '42501';
  END IF;

  SELECT i.document_id INTO v_existing
    FROM public.budget_document_ingests i
   WHERE i.project_id = p_project_id AND i.content_sha256 = p_sha256;
  IF v_existing IS NOT NULL THEN
    RETURN QUERY SELECT v_existing, false;
    RETURN;
  END IF;

  BEGIN
    INSERT INTO public.source_documents (id, project_id, partnership_id, uploader_side, visible_to_vendor, kind, file_name, blob_path)
    VALUES (p_document_id, p_project_id, NULL, 'agency', false, 'file', p_file_name, p_blob_path);
    INSERT INTO public.budget_document_ingests (document_id, project_id, content_sha256, content_type, byte_size)
    VALUES (p_document_id, p_project_id, p_sha256, p_content_type, p_byte_size);
  EXCEPTION WHEN unique_violation THEN
    -- A concurrent upload of the same bytes won; converge on it.
    SELECT i.document_id INTO v_existing
      FROM public.budget_document_ingests i
     WHERE i.project_id = p_project_id AND i.content_sha256 = p_sha256;
    IF v_existing IS NULL THEN
      RAISE;
    END IF;
    RETURN QUERY SELECT v_existing, false;
    RETURN;
  END;

  RETURN QUERY SELECT p_document_id, true;
END;
$function$;
REVOKE ALL ON FUNCTION public."budget_feeder_register_document"(p_project_id uuid, p_document_id uuid, p_file_name text, p_blob_path text, p_sha256 text, p_content_type text, p_byte_size integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."budget_feeder_register_document"(p_project_id uuid, p_document_id uuid, p_file_name text, p_blob_path text, p_sha256 text, p_content_type text, p_byte_size integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public."budget_feeder_register_document"(p_project_id uuid, p_document_id uuid, p_file_name text, p_blob_path text, p_sha256 text, p_content_type text, p_byte_size integer) TO service_role;
CREATE OR REPLACE FUNCTION public.budget_lines_compute_estimate()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_estimate numeric;
BEGIN
  IF NEW.unit_rate IS NULL THEN
    RETURN NEW;
  END IF;

  v_estimate := round(coalesce(NEW.quantity, 1) * NEW.unit_rate * coalesce(NEW.multiplier, 1), 2);

  IF abs(v_estimate) >= 1000000000000 THEN
    RAISE EXCEPTION 'budget line total % is too large: quantity x rate x multiplier must stay below 1,000,000,000,000.00 either way', v_estimate
      USING ERRCODE = '22003';
  END IF;

  NEW.estimate := v_estimate;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."budget_lines_compute_estimate"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."budget_lines_compute_estimate"() TO service_role;
CREATE OR REPLACE FUNCTION public.budget_unarchive_project_documents(p_project_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_n integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.projects pr
    WHERE pr.id = p_project_id
      AND pr.org_id IN (SELECT public.current_user_org_ids())
  ) THEN
    RAISE EXCEPTION 'budget_unarchive_project_documents: project % is not visible to the caller as its agency', p_project_id
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.source_documents
     SET archived_at = NULL
   WHERE project_id = p_project_id
     AND archived_at IS NOT NULL;

  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$function$;
REVOKE ALL ON FUNCTION public."budget_unarchive_project_documents"(p_project_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."budget_unarchive_project_documents"(p_project_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public."budget_unarchive_project_documents"(p_project_id uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.current_user_active_counterparty_user_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH my_orgs AS (
    SELECT m.org_id FROM public.org_members m WHERE m.user_id = auth.uid()
  ),
  active_counterparties AS (
    SELECT p.vendor_org_id AS org_id
      FROM public.partnerships p
     WHERE p.lead_org_id IN (SELECT org_id FROM my_orgs)
       AND p.vendor_org_id IS NOT NULL
       AND p.status = 'active'
    UNION
    SELECT p.lead_org_id AS org_id
      FROM public.partnerships p
     WHERE p.vendor_org_id IN (SELECT org_id FROM my_orgs)
       AND p.status = 'active'
  )
  SELECT m.user_id
  FROM public.org_members m
  WHERE m.org_id IN (SELECT org_id FROM active_counterparties);
$function$;
REVOKE ALL ON FUNCTION public."current_user_active_counterparty_user_ids"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."current_user_active_counterparty_user_ids"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."current_user_active_counterparty_user_ids"() TO service_role;
CREATE OR REPLACE FUNCTION public.current_user_admin_org_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT m.org_id
  FROM public.org_members m
  WHERE m.user_id = auth.uid()
    AND m.role IN ('owner', 'admin');
$function$;
REVOKE ALL ON FUNCTION public."current_user_admin_org_ids"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."current_user_admin_org_ids"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."current_user_admin_org_ids"() TO service_role;
CREATE OR REPLACE FUNCTION public.current_user_commercial_counterparty_org_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH my_orgs AS (
    SELECT m.org_id FROM public.org_members m WHERE m.user_id = auth.uid()
  )
  SELECT p.vendor_org_id AS org_id
    FROM public.partnerships p
   WHERE p.lead_org_id IN (SELECT org_id FROM my_orgs)
     AND p.vendor_org_id IS NOT NULL
     AND p.status IS DISTINCT FROM 'terminated'
     AND p.status IS DISTINCT FROM 'removed'
  UNION
  SELECT p.lead_org_id AS org_id
    FROM public.partnerships p
   WHERE p.vendor_org_id IN (SELECT org_id FROM my_orgs)
     AND p.status IS DISTINCT FROM 'terminated'
     AND p.status IS DISTINCT FROM 'removed';
$function$;
REVOKE ALL ON FUNCTION public."current_user_commercial_counterparty_org_ids"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."current_user_commercial_counterparty_org_ids"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."current_user_commercial_counterparty_org_ids"() TO service_role;
CREATE OR REPLACE FUNCTION public.current_user_commercial_counterparty_user_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH my_orgs AS (
    SELECT m.org_id FROM public.org_members m WHERE m.user_id = auth.uid()
  ),
  commercial_counterparties AS (
    SELECT p.vendor_org_id AS org_id
      FROM public.partnerships p
     WHERE p.lead_org_id IN (SELECT org_id FROM my_orgs)
       AND p.vendor_org_id IS NOT NULL
       AND p.status IN ('pending', 'active', 'suspended')
    UNION
    SELECT p.lead_org_id AS org_id
      FROM public.partnerships p
     WHERE p.vendor_org_id IN (SELECT org_id FROM my_orgs)
       AND p.status IN ('pending', 'active', 'suspended')
  )
  SELECT m.user_id
  FROM public.org_members m
  WHERE m.org_id IN (SELECT org_id FROM commercial_counterparties);
$function$;
REVOKE ALL ON FUNCTION public."current_user_commercial_counterparty_user_ids"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."current_user_commercial_counterparty_user_ids"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."current_user_commercial_counterparty_user_ids"() TO service_role;
CREATE OR REPLACE FUNCTION public.current_user_counterparty_org_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH my_orgs AS (
    SELECT m.org_id FROM public.org_members m WHERE m.user_id = auth.uid()
  )
  SELECT p.vendor_org_id AS org_id
    FROM public.partnerships p
   WHERE p.lead_org_id IN (SELECT org_id FROM my_orgs)
     AND p.vendor_org_id IS NOT NULL
  UNION
  SELECT p.lead_org_id AS org_id
    FROM public.partnerships p
   WHERE p.vendor_org_id IN (SELECT org_id FROM my_orgs);
$function$;
REVOKE ALL ON FUNCTION public."current_user_counterparty_org_ids"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."current_user_counterparty_org_ids"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."current_user_counterparty_org_ids"() TO service_role;
CREATE OR REPLACE FUNCTION public.current_user_email()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT p.email
  FROM public.profiles p
  WHERE p.id = auth.uid();
$function$;
REVOKE ALL ON FUNCTION public."current_user_email"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."current_user_email"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."current_user_email"() TO service_role;
CREATE OR REPLACE FUNCTION public.current_user_entitled_lead_org_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH memberships AS (
    SELECT m.org_id
    FROM public.org_members m
    WHERE m.user_id = auth.uid()
  ),
  acting AS (
    SELECT ms.org_id
    FROM memberships ms
    WHERE (SELECT count(*) FROM memberships) = 1
    UNION
    SELECT ms.org_id
    FROM memberships ms
    JOIN public.profiles p ON p.id = auth.uid() AND p.active_org_id = ms.org_id
    WHERE (SELECT count(*) FROM memberships) > 1
  )
  SELECT o.id
  FROM public.organizations o
  JOIN acting a ON a.org_id = o.id
  WHERE o.is_lead_agency IS TRUE
    AND o.is_paid IS TRUE;
$function$;
REVOKE ALL ON FUNCTION public."current_user_entitled_lead_org_ids"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."current_user_entitled_lead_org_ids"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."current_user_entitled_lead_org_ids"() TO service_role;
CREATE OR REPLACE FUNCTION public.current_user_org_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT m.org_id
  FROM public.org_members m
  WHERE m.user_id = auth.uid();
$function$;
REVOKE ALL ON FUNCTION public."current_user_org_ids"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."current_user_org_ids"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."current_user_org_ids"() TO service_role;
CREATE OR REPLACE FUNCTION public.current_user_org_member_user_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT m.user_id
  FROM public.org_members m
  WHERE m.org_id IN (SELECT public.current_user_org_ids());
$function$;
REVOKE ALL ON FUNCTION public."current_user_org_member_user_ids"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."current_user_org_member_user_ids"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."current_user_org_member_user_ids"() TO service_role;
CREATE OR REPLACE FUNCTION public.current_user_visible_profile_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT m.user_id
  FROM public.org_members m
  WHERE m.org_id IN (SELECT public.current_user_org_ids())
     OR m.org_id IN (SELECT public.current_user_commercial_counterparty_org_ids());
$function$;
REVOKE ALL ON FUNCTION public."current_user_visible_profile_ids"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."current_user_visible_profile_ids"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."current_user_visible_profile_ids"() TO service_role;
CREATE OR REPLACE FUNCTION public.decline_org_invitation(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid     uuid := auth.uid();
  v_email   text := public.current_user_email();
  v_inv     public.org_invitations%ROWTYPE;
  v_orgname text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'You must be signed in to respond to an invitation.'
      USING ERRCODE = 'LG002';
  END IF;

  SELECT * INTO v_inv
  FROM public.org_invitations
  WHERE token = p_token
  FOR UPDATE;

  IF NOT FOUND
     OR v_email IS NULL
     OR v_inv.email IS NULL
     OR lower(btrim(v_inv.email)) <> lower(btrim(v_email)) THEN
    RAISE EXCEPTION 'That invitation could not be found.'
      USING ERRCODE = 'LG001';
  END IF;

  -- NO 'expired' STAMP HERE EITHER, for the reason set out at length in
  -- accept_org_invitation() above: the RAISE aborts the transaction, so
  -- any UPDATE written here would be rolled back every time and would be
  -- dead code that reads as working. The durable writer is the create
  -- route's pre-insert sweep and nothing else.
  IF v_inv.expires_at <= now() THEN
    RAISE EXCEPTION 'That invitation has expired.'
      USING ERRCODE = 'LG004';
  END IF;

  IF v_inv.status <> 'pending' THEN
    RAISE EXCEPTION 'That invitation is no longer open.'
      USING ERRCODE = 'LG003';
  END IF;

  UPDATE public.org_invitations
     SET status     = 'declined',
         updated_at = now()
   WHERE id = v_inv.id;

  SELECT o.name INTO v_orgname
  FROM public.organizations o
  WHERE o.id = v_inv.org_id;

  RETURN jsonb_build_object(
    'invitation_id', v_inv.id,
    'org_id',        v_inv.org_id,
    'org_name',      v_orgname
  );
END;
$function$;
REVOKE ALL ON FUNCTION public."decline_org_invitation"(p_token text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."decline_org_invitation"(p_token text) TO authenticated;
GRANT EXECUTE ON FUNCTION public."decline_org_invitation"(p_token text) TO service_role;
CREATE OR REPLACE FUNCTION public.delivery_review_private_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_org uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.review_id IS DISTINCT FROM OLD.review_id
       OR NEW.org_id IS DISTINCT FROM OLD.org_id THEN
      RAISE EXCEPTION 'delivery_review_private.review_id and org_id cannot be changed'
        USING ERRCODE = 'LG111';
    END IF;
    NEW.created_at := OLD.created_at;
    NEW.updated_at := clock_timestamp();
    RETURN NEW;
  END IF;

  -- INSERT. Read under the CALLER's row level security; the caller's org_id is ignored.
  SELECT d.org_id INTO v_org FROM public.delivery_reviews d WHERE d.id = NEW.review_id;

  IF v_org IS NULL THEN
    RAISE EXCEPTION 'delivery_review_private: review_id must be an existing delivery review the caller can see'
      USING ERRCODE = 'LG111';
  END IF;

  NEW.org_id     := v_org;
  NEW.created_at := now();
  NEW.updated_at := NEW.created_at;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."delivery_review_private_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."delivery_review_private_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.delivery_reviews_private_columns_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_set text[] := ARRAY[]::text[];
BEGIN
  IF NEW.on_time_notes       IS NOT NULL THEN v_set := array_append(v_set, 'on_time_notes'); END IF;
  IF NEW.on_budget_notes     IS NOT NULL THEN v_set := array_append(v_set, 'on_budget_notes'); END IF;
  IF NEW.client_feedback     IS NOT NULL THEN v_set := array_append(v_set, 'client_feedback'); END IF;
  IF NEW.ai_delta_summary    IS NOT NULL THEN v_set := array_append(v_set, 'ai_delta_summary'); END IF;
  IF NEW.would_work_again    IS NOT NULL THEN v_set := array_append(v_set, 'would_work_again'); END IF;
  IF NEW.budget_variance_pct IS NOT NULL THEN v_set := array_append(v_set, 'budget_variance_pct'); END IF;

  IF cardinality(v_set) = 0 THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'That is not a field that can be stored on a delivery review.'
    USING ERRCODE = 'LG112',
          DETAIL  = format(
            'delivery_reviews.%s must stay null. Since migration 112 the lead agency''s private review fields live in delivery_review_private, which no vendor can read. This guard refuses every caller, the service role included.',
            array_to_string(v_set, ', delivery_reviews.')
          );
END;
$function$;
REVOKE ALL ON FUNCTION public."delivery_reviews_private_columns_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."delivery_reviews_private_columns_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.discoverable_profiles(p_role text DEFAULT NULL::text, p_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object(
           'id',                   p.id,
           'full_name',            p.full_name,
           'company_name',         p.company_name,
           'display_name',         p.display_name,
           'bio',                  CASE WHEN strpos(p.bio, E'\n\n__LIGAMENT_PARTNER_RATE_V1__\n') > 0
                                        THEN rtrim(left(p.bio, strpos(p.bio, E'\n\n__LIGAMENT_PARTNER_RATE_V1__\n') - 1), E' \t\r\n')
                                        ELSE p.bio END,
           'location',             p.location,
           'website',              p.website,
           'company_website',      p.company_website,
           'company_linkedin_url', p.company_linkedin_url,
           'agency_type',          p.agency_type,
           'avatar_url',           p.avatar_url,
           'company_logo_url',     p.company_logo_url,
           'reel_url',             p.reel_url,
           'capabilities',         p.capabilities,
           'work_examples',        p.work_examples,
           'business_criteria',    CASE WHEN jsonb_typeof(p.business_criteria::jsonb) = 'object'
                                         AND jsonb_typeof(p.business_criteria::jsonb -> 'insurance') = 'object'
                                        THEN jsonb_set(p.business_criteria::jsonb, '{insurance}',
                                                       (p.business_criteria::jsonb -> 'insurance') - 'coi_document_url')
                                        ELSE p.business_criteria::jsonb END,
           'is_discoverable',      true)
  FROM public.profiles p
  WHERE p.is_discoverable = true
    AND auth.uid() IS NOT NULL
    AND (p_role IS NULL OR p.role = p_role OR p.active_role = p_role)
    AND (p_ids IS NULL OR p.id = ANY (p_ids))
  ORDER BY p.company_name NULLS LAST, p.id;
$function$;
REVOKE ALL ON FUNCTION public."discoverable_profiles"(p_role text, p_ids uuid[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."discoverable_profiles"(p_role text, p_ids uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public."discoverable_profiles"(p_role text, p_ids uuid[]) TO service_role;
CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  chosen_role text;
  other_role  text;
  org_name    text;
  new_org_id  uuid;
BEGIN
  chosen_role := CASE
    WHEN NEW.raw_user_meta_data->>'role' = 'partner' THEN 'partner'
    ELSE 'agency'
  END;

  other_role := CASE WHEN chosen_role = 'partner' THEN 'agency' ELSE 'partner' END;

  -- is_paid, is_admin and demo_access remain deliberately absent. All three
  -- default to FALSE: a new signup lands unpaid, non-admin, without demo
  -- access, and access is granted from the admin panel per account. No email
  -- address is compared anywhere in this function.
  INSERT INTO public.profiles (
    id, email, full_name, company_name,
    role, active_role, secondary_role
  )
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    COALESCE(NEW.raw_user_meta_data->>'company_name', ''),
    chosen_role,
    chosen_role,
    other_role
  )
  ON CONFLICT (id) DO UPDATE SET
    email        = EXCLUDED.email,
    full_name    = COALESCE(EXCLUDED.full_name, profiles.full_name),
    company_name = COALESCE(EXCLUDED.company_name, profiles.company_name);
    -- role/active_role/secondary_role are deliberately absent from the DO
    -- UPDATE list, exactly as in 056 and 078: a re-fired trigger on an
    -- existing profile must never rewrite a role the user has since changed.

  -- ---------------------------------------------------------------
  -- Organization and owner membership. Added by migration 079.
  -- ---------------------------------------------------------------
  IF NOT EXISTS (SELECT 1 FROM public.org_members m WHERE m.user_id = NEW.id) THEN

    -- The profile insert writes COALESCE(..., ''), so company_name can be an
    -- empty string. organizations.name is NOT NULL and an organization named
    -- '' is worse than useless in a member list, so the name falls back
    -- through full_name, then the local part of the email address, then a
    -- literal. All 16 profiles live on 2026-08-17 carry a non-empty
    -- company_name, so this chain is for the future, not the backfill.
    org_name := COALESCE(
      NULLIF(btrim(COALESCE(NEW.raw_user_meta_data->>'company_name', '')), ''),
      NULLIF(btrim(COALESCE(NEW.raw_user_meta_data->>'full_name', '')), ''),
      NULLIF(split_part(COALESCE(NEW.email, ''), '@', 1), ''),
      'Untitled organization'
    );

    -- Capability flags by the same rule as the PHASE 2 backfill: anything
    -- that is not exactly 'partner' is a lead agency. Exactly one flag is
    -- true, so organizations_has_a_capability cannot fire.
    -- primary_contact_user_id is set EXPLICITLY to NEW.id, not left to the
    -- backfill's id coincidence: this organization's id is gen_random_uuid()
    -- and belongs to no user. Without this line every account created after
    -- 079 gets an organization with no contact, and all thirteen embeds fall
    -- back for it from its first day. The profile INSERT above has already
    -- committed the profiles row inside this same statement, so the foreign
    -- key to profiles(id) is satisfiable here.
    INSERT INTO public.organizations (name, primary_contact_user_id,
                                      is_lead_agency, is_vendor)
    VALUES (org_name, NEW.id, chosen_role = 'agency', chosen_role = 'partner')
    RETURNING id INTO new_org_id;

    INSERT INTO public.org_members (org_id, user_id, role)
    VALUES (new_org_id, NEW.id, 'owner')
    ON CONFLICT (org_id, user_id) DO NOTHING;

  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."handle_new_user"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."handle_new_user"() TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."handle_new_user"() TO anon;
GRANT EXECUTE ON FUNCTION public."handle_new_user"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."handle_new_user"() TO service_role;
CREATE OR REPLACE FUNCTION public.invitation_requests_write_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_allow CONSTANT text[] := ARRAY['id', 'vendor_org_id', 'agency_email', 'agency_name', 'message', 'status', 'created_at'];
  v_off   text;
BEGIN
  IF auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'An invitation request cannot be changed.'
      USING ERRCODE = '42501', DETAIL = 'invitation_requests is written once by the vendor (migration 124, ruling 34).';
  END IF;

  SELECT n.key INTO v_off
    FROM jsonb_each(to_jsonb(NEW) - v_allow) n
   WHERE n.value <> 'null'::jsonb
   ORDER BY n.key
   LIMIT 1;
  IF v_off IS NULL AND NEW.status IS DISTINCT FROM 'pending' THEN
    v_off := 'status';
  END IF;
  IF v_off IS NULL AND NEW.created_at IS DISTINCT FROM now() THEN
    v_off := 'created_at';
  END IF;
  IF v_off IS NOT NULL THEN
    RAISE EXCEPTION 'You cannot set invitation_requests.%.', v_off
      USING ERRCODE = '42501', DETAIL = 'A request names the agency and carries a message; it is pending and created_at is the default (migration 124, ruling 34).';
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."invitation_requests_write_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."invitation_requests_write_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.ledger_entries_feeder_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_amount    numeric;
  v_is_refund uuid;
  v_voided    timestamptz;
  v_found     boolean;
  v_sum       numeric;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.review_state NOT IN ('needs_review', 'accepted') THEN
      RAISE EXCEPTION 'a ledger entry is filed as needs_review or accepted, not %', NEW.review_state
        USING ERRCODE = '23514', DETAIL = 'Migration 123: rejection is a review decision.';
    END IF;
    IF NEW.reviewed_at IS NOT NULL OR NEW.reviewed_by IS NOT NULL THEN
      RAISE EXCEPTION 'reviewed_at and reviewed_by are set by a review, not on insert'
        USING ERRCODE = '23514', DETAIL = 'Migration 123.';
    END IF;
    -- Ruling 2: below 0.7 always waits for a person.
    IF NEW.category_confidence IS NOT NULL AND NEW.category_confidence < 0.7 THEN
      NEW.review_state := 'needs_review';
    END IF;
  ELSE
    -- The model's confidence and reasoning are a record of what it said.
    IF NEW.category_confidence IS DISTINCT FROM OLD.category_confidence
       OR NEW.category_reasoning IS DISTINCT FROM OLD.category_reasoning THEN
      RAISE EXCEPTION 'ledger_entries.category_confidence and category_reasoning are immutable'
        USING ERRCODE = '23514', DETAIL = 'Migration 123.';
    END IF;
    IF OLD.refund_of IS NOT NULL AND NEW.refund_of IS DISTINCT FROM OLD.refund_of THEN
      RAISE EXCEPTION 'a refund''s link to its original entry cannot change once set'
        USING ERRCODE = '23514', DETAIL = 'Migration 123, ruling 6.';
    END IF;
    -- A rejected entry is closed.
    IF OLD.review_state = 'rejected'
       AND (NEW.category_id IS DISTINCT FROM OLD.category_id OR NEW.budget_line_id IS DISTINCT FROM OLD.budget_line_id
            OR NEW.amount IS DISTINCT FROM OLD.amount OR NEW.voided_at IS DISTINCT FROM OLD.voided_at
            OR NEW.refund_of IS DISTINCT FROM OLD.refund_of) THEN
      RAISE EXCEPTION 'a rejected ledger entry cannot be changed'
        USING ERRCODE = '23514', DETAIL = 'Migration 123.';
    END IF;

    IF NEW.review_state IS DISTINCT FROM OLD.review_state THEN
      IF NOT (OLD.review_state = 'needs_review' AND NEW.review_state IN ('accepted', 'rejected')) THEN
        RAISE EXCEPTION 'a ledger entry cannot move from % to %', OLD.review_state, NEW.review_state
          USING ERRCODE = '23514', DETAIL = 'Migration 123: needs_review moves to accepted or rejected, and nothing moves back.';
      END IF;
      -- Ruling 2: a person decides. The trusted path has no person.
      IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'a review decision is made by a person'
          USING ERRCODE = '42501', DETAIL = 'Migration 123, ruling 2.';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.projects pr
                      WHERE pr.id = NEW.project_id
                        AND pr.org_id IN (SELECT public.current_user_entitled_lead_org_ids())) THEN
        RAISE EXCEPTION 'only a member of the project''s paid lead agency reviews its ledger'
          USING ERRCODE = '42501', DETAIL = 'Migration 123.';
      END IF;
      NEW.reviewed_at := now();
      NEW.reviewed_by := auth.uid();
    ELSIF NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by THEN
      RAISE EXCEPTION 'reviewed_at and reviewed_by are set by a review only'
        USING ERRCODE = '23514', DETAIL = 'Migration 123.';
    END IF;

    -- An original's amount never drops below what has been refunded against it.
    IF NEW.amount IS DISTINCT FROM OLD.amount THEN
      SELECT coalesce(sum(-le.amount), 0) INTO v_sum
        FROM public.ledger_entries le
       WHERE le.project_id = NEW.project_id AND le.refund_of = NEW.id AND le.voided_at IS NULL;
      IF v_sum > 0 AND NEW.amount < v_sum THEN
        RAISE EXCEPTION 'this entry has % refunded against it; its amount cannot drop below that', v_sum
          USING ERRCODE = '23514', DETAIL = 'Migration 123, ruling 6.';
      END IF;
    END IF;
  END IF;

  -- Ruling 6: check the refund whenever it is linked, re-priced or un-voided.
  IF NEW.refund_of IS NOT NULL AND NEW.voided_at IS NULL
     AND (TG_OP = 'INSERT' OR OLD.refund_of IS NULL OR NEW.amount IS DISTINCT FROM OLD.amount OR OLD.voided_at IS NOT NULL) THEN
    IF NEW.amount >= 0 THEN
      RAISE EXCEPTION 'a refund is a negative amount'
        USING ERRCODE = '23514', DETAIL = 'Migration 123, ruling 6.';
    END IF;
    SELECT le.amount, le.refund_of, le.voided_at, true INTO v_amount, v_is_refund, v_voided, v_found
      FROM public.ledger_entries le
     WHERE le.project_id = NEW.project_id AND le.id = NEW.refund_of
       FOR UPDATE;
    -- Not visible or not in this project: the composite foreign key answers (23503).
    IF coalesce(v_found, false) THEN
      IF v_amount <= 0 OR v_is_refund IS NOT NULL OR v_voided IS NOT NULL THEN
        RAISE EXCEPTION 'a refund links to a non-voided original entry with a positive amount, never to another refund'
          USING ERRCODE = '23514', DETAIL = 'Migration 123, ruling 6.';
      END IF;
      SELECT coalesce(sum(-le.amount), 0) INTO v_sum
        FROM public.ledger_entries le
       WHERE le.project_id = NEW.project_id AND le.refund_of = NEW.refund_of AND le.voided_at IS NULL AND le.id <> NEW.id;
      IF v_sum + (-NEW.amount) > v_amount THEN
        RAISE EXCEPTION 'refunds against this entry would total % of its %', v_sum + (-NEW.amount), v_amount
          USING ERRCODE = '23514', DETAIL = 'Migration 123, ruling 6: a partial refund is at most the whole.';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."ledger_entries_feeder_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."ledger_entries_feeder_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.ledger_entries_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.original_category_id IS NULL THEN
      NEW.original_category_id := NEW.category_id;
    ELSIF NEW.original_category_id <> NEW.category_id THEN
      RAISE EXCEPTION 'ledger_entries: an entry is originally filed under the category it is created in (original %, category %)',
        NEW.original_category_id, NEW.category_id
        USING ERRCODE = '23514';
    END IF;
  ELSE
    IF NEW.original_category_id IS DISTINCT FROM OLD.original_category_id
       OR NEW.project_id IS DISTINCT FROM OLD.project_id
       OR NEW.source_document_id IS DISTINCT FROM OLD.source_document_id THEN
      RAISE EXCEPTION 'ledger_entries.original_category_id, project_id and source_document_id are immutable'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."ledger_entries_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."ledger_entries_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.milestone_events_write_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  -- Every column known today. One added later is refused for a vendor until it is classified here.
  v_known CONSTANT text[] := ARRAY['id', 'org_id', 'vendor_org_id', 'partnership_id', 'actor_id', 'actor_email', 'actor_side',
                                   'event_type', 'subject_type', 'subject_id', 'payload', 'created_at'];
  v_off    text;
  v_scope  text;
  v_status text;
  v_keep   jsonb := '{}'::jsonb;
  v_part   jsonb;
BEGIN
  -- 118's trusted path: the service role, migrations, the SQL Editor. Untouched.
  IF auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  -- An agency's own row, written by a member of that agency. Untouched here; its policy checks it.
  IF NEW.actor_side = 'agency' AND coalesce(NEW.org_id IN (SELECT public.current_user_org_ids()), false) THEN
    RETURN NEW;
  END IF;

  -- Everything else is a vendor's.
  SELECT n.key INTO v_off
    FROM jsonb_each(to_jsonb(NEW) - v_known) n
   WHERE n.value <> 'null'::jsonb
   ORDER BY n.key
   LIMIT 1;
  IF v_off IS NULL AND NEW.created_at IS DISTINCT FROM now() THEN
    v_off := 'created_at';
  END IF;
  IF v_off IS NOT NULL THEN
    RAISE EXCEPTION 'A vendor cannot set milestone_events.%.', v_off
      USING ERRCODE = '42501', DETAIL = 'created_at is the default, and only the known columns may be set (migration 124, ruling 29).';
  END IF;

  IF NEW.actor_side IS DISTINCT FROM 'vendor'
     OR auth.uid() IS NULL OR NEW.actor_id IS DISTINCT FROM auth.uid() OR NEW.actor_email IS NOT NULL
     OR NOT coalesce(NEW.vendor_org_id IN (SELECT public.current_user_org_ids()), false) THEN
    RAISE EXCEPTION 'An activity entry must be in your own name.'
      USING ERRCODE = '42501', DETAIL = 'actor_side is vendor, actor_id is the signed-in user, actor_email is NULL and vendor_org_id is one of their organizations (migration 124).';
  END IF;

  IF NEW.event_type IN ('invitation.accept', 'invitation.decline') THEN
    -- Ruling 31. The partnership is the subject, and it must already say what the entry says.
    SELECT p.status INTO v_status
      FROM public.partnerships p
     WHERE p.id = NEW.partnership_id
       AND p.lead_org_id = NEW.org_id
       AND p.vendor_org_id = NEW.vendor_org_id;
    IF NOT FOUND OR NEW.subject_type IS DISTINCT FROM 'partnership' OR NEW.subject_id IS DISTINCT FROM NEW.partnership_id
       OR v_status IS DISTINCT FROM (CASE NEW.event_type WHEN 'invitation.accept' THEN 'active' ELSE 'terminated' END) THEN
      RAISE EXCEPTION 'That invitation entry does not match your partnership.'
        USING ERRCODE = '42501', DETAIL = 'The subject is the vendor''s own partnership with org_id, active after an accept and terminated after a decline (migration 124, ruling 31).';
    END IF;
    NEW.payload := '{}'::jsonb;

  ELSIF NEW.event_type IN ('rfp.view', 'nda.acknowledge') THEN
    -- The inbox row is the caller's by organization, or by email (the 079 test).
    SELECT i.scope_item_name INTO v_scope
      FROM public.partner_rfp_inbox i
     WHERE NEW.subject_type = 'rfp_inbox'
       AND i.id = NEW.subject_id
       AND i.lead_org_id = NEW.org_id
       AND (i.vendor_org_id IN (SELECT public.current_user_org_ids())
            OR EXISTS (SELECT 1 FROM public.profiles pr
                        WHERE pr.id = auth.uid() AND lower(btrim(pr.email)) = lower(btrim(i.recipient_email))));
    IF NOT FOUND THEN
      RAISE EXCEPTION 'That entry must be about an RFP sent to you.'
        USING ERRCODE = '42501', DETAIL = 'The subject is a partner_rfp_inbox row of org_id that is the caller''s (migration 124, ruling 29).';
    END IF;
    NEW.payload := jsonb_build_object('scope_item_name', nullif(btrim(v_scope), ''));

  ELSIF NEW.event_type IN ('bid.submit', 'bid.revise') THEN
    SELECT i.scope_item_name INTO v_scope
      FROM public.partner_rfp_responses b
      LEFT JOIN public.partner_rfp_inbox i ON i.id = b.inbox_item_id
     WHERE NEW.subject_type = 'bid'
       AND b.id = NEW.subject_id
       AND b.lead_org_id = NEW.org_id
       AND b.vendor_org_id = NEW.vendor_org_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'That entry must be about your own bid.'
        USING ERRCODE = '42501', DETAIL = 'The subject is a partner_rfp_responses row of org_id and vendor_org_id (migration 124, ruling 29).';
    END IF;
    NEW.payload := jsonb_build_object('scope_item_name', nullif(btrim(v_scope), ''));

  ELSIF NEW.event_type = 'status_update.post' THEN
    -- A vendor cannot read public.projects (126), so the owner comes from vendor_awarded_projects().
    IF NEW.subject_type IS DISTINCT FROM 'project'
       OR NOT EXISTS (SELECT 1 FROM public.project_assignments pa
                        JOIN public.partnerships p ON p.id = pa.partnership_id
                       WHERE pa.project_id = NEW.subject_id AND pa.partnership_id = NEW.partnership_id
                         AND pa.status IN ('awarded', 'completed')
                         AND p.lead_org_id = NEW.org_id AND p.vendor_org_id = NEW.vendor_org_id)
       OR NOT EXISTS (SELECT 1 FROM public.vendor_awarded_projects(ARRAY[NEW.subject_id]) v
                       WHERE (v ->> 'org_id')::uuid = NEW.org_id) THEN
      RAISE EXCEPTION 'That entry must be about a project awarded to you.'
        USING ERRCODE = '42501', DETAIL = 'The subject is a project of org_id, awarded to partnership_id (migration 124, ruling 29).';
    END IF;
    v_part := NEW.payload -> 'completion_pct';
    IF v_part IS NOT NULL AND v_part <> 'null'::jsonb THEN
      -- CASE, because the cast must not be tried on a value that is not a number.
      IF NOT (CASE WHEN jsonb_typeof(v_part) = 'number' THEN (v_part #>> '{}')::numeric BETWEEN 0 AND 100 ELSE false END) THEN
        RAISE EXCEPTION 'Completion must be a number from 0 to 100.'
          USING ERRCODE = '42501', DETAIL = 'milestone_events.payload.completion_pct (migration 124, ruling 30).';
      END IF;
      v_keep := v_keep || jsonb_build_object('completion_pct', v_part);
    END IF;
    v_part := NEW.payload -> 'status';
    IF v_part IS NOT NULL AND v_part <> 'null'::jsonb THEN
      -- A code such as on_track. No sentence reaches the agency's feed this way.
      IF jsonb_typeof(v_part) <> 'string' OR (v_part #>> '{}') !~ '^[a-z_]{1,40}$' THEN
        RAISE EXCEPTION 'That is not a status.'
          USING ERRCODE = '42501', DETAIL = 'milestone_events.payload.status is a lower case code (migration 124, ruling 30).';
      END IF;
      v_keep := v_keep || jsonb_build_object('status', v_part);
    END IF;
    NEW.payload := v_keep;

  ELSE
    RAISE EXCEPTION 'A vendor cannot write that activity entry.'
      USING ERRCODE = '42501', DETAIL = format('Event type %s is not one a vendor may write (migration 124, ruling 29).', coalesce(NEW.event_type, 'NULL'));
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."milestone_events_write_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."milestone_events_write_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.onboarding_packages_write_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_allow    CONSTANT text[] := ARRAY['status', 'partner_reviewed_at', 'updated_at'];
  v_proj_org uuid;
  v_off      text;
BEGIN
  IF auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  -- Ruling 19, every session, the agency included.
  IF TG_OP = 'UPDATE' THEN
    v_off := CASE WHEN NEW.created_at     IS DISTINCT FROM OLD.created_at     THEN 'created_at'
                  WHEN NEW.id             IS DISTINCT FROM OLD.id             THEN 'id'
                  WHEN NEW.org_id         IS DISTINCT FROM OLD.org_id         THEN 'org_id'
                  WHEN NEW.partnership_id IS DISTINCT FROM OLD.partnership_id THEN 'partnership_id'
                  WHEN NEW.project_id     IS DISTINCT FROM OLD.project_id     THEN 'project_id' END;
    IF v_off IS NOT NULL THEN
      RAISE EXCEPTION 'onboarding_packages.% cannot be changed once the package is sent.', v_off
        USING ERRCODE = '42501',
              DETAIL  = 'A package''s project, partnership, organization and creation time are fixed for every session (migration 122, ruling 19).';
    END IF;
  ELSE
    SELECT pr.org_id INTO v_proj_org FROM public.projects pr WHERE pr.id = NEW.project_id;
    IF v_proj_org IS NULL OR v_proj_org IS DISTINCT FROM NEW.org_id THEN
      RAISE EXCEPTION 'A package''s organization must be the project''s organization.'
        USING ERRCODE = '42501',
              DETAIL  = 'onboarding_packages.org_id must equal projects.org_id of project_id (migration 122, ruling 19).';
    END IF;
  END IF;

  IF coalesce(NEW.org_id IN (SELECT public.current_user_org_ids()), false) THEN
    RETURN NEW;
  END IF;

  -- Everyone else is a vendor session here.
  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'A vendor cannot create an onboarding package.'
      USING ERRCODE = '42501',
            DETAIL  = 'Packages are sent by the lead agency (migration 122).';
  END IF;

  -- Ruling 18 (a): a reviewed package refuses every vendor change.
  IF OLD.status IS DISTINCT FROM 'sent' THEN
    RAISE EXCEPTION 'This onboarding package is already reviewed.'
      USING ERRCODE = '42501',
            DETAIL  = 'The only vendor move is sent -> reviewed, once (migration 122, ruling 18).';
  END IF;

  SELECT o.key INTO v_off
    FROM jsonb_each(to_jsonb(OLD) - v_allow) o
    LEFT JOIN jsonb_each(to_jsonb(NEW) - v_allow) n ON n.key = o.key
   WHERE n.value IS DISTINCT FROM o.value
   ORDER BY o.key
   LIMIT 1;
  IF v_off IS NOT NULL THEN
    RAISE EXCEPTION 'A vendor cannot change onboarding_packages.%.', v_off
      USING ERRCODE = '42501',
            DETAIL  = 'A vendor may only mark a package reviewed (migration 122).';
  END IF;

  IF NEW.status IS DISTINCT FROM 'reviewed' THEN
    RAISE EXCEPTION 'A vendor can only mark a package reviewed, not %.', coalesce(NEW.status, 'NULL')
      USING ERRCODE = '42501',
            DETAIL  = 'The only vendor move is sent -> reviewed (migration 122).';
  END IF;

  -- The database's clock, whatever the request sent.
  NEW.partner_reviewed_at := now();
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."onboarding_packages_write_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."onboarding_packages_write_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.org_has_member_with_email(p_org_id uuid, p_email text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.org_members m
    JOIN public.profiles pr ON pr.id = m.user_id
    WHERE m.org_id = p_org_id
      AND p_email IS NOT NULL
      AND pr.email IS NOT NULL
      AND lower(btrim(pr.email)) = lower(btrim(p_email))
  );
$function$;
REVOKE ALL ON FUNCTION public."org_has_member_with_email"(p_org_id uuid, p_email text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."org_has_member_with_email"(p_org_id uuid, p_email text) TO authenticated;
GRANT EXECUTE ON FUNCTION public."org_has_member_with_email"(p_org_id uuid, p_email text) TO service_role;
CREATE OR REPLACE FUNCTION public.organizations_guard_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  -- THE PERMIT LIST. THE ONLY PLACE IT EXISTS IN THIS FUNCTION - there is
  -- no second chain to keep in step with it, which is the point.
  -- Derived from docs/092-organizations-writer-census.md, W1.
  v_permitted CONSTANT text[] := ARRAY['name'];
  v_old_rest  jsonb;
  v_new_rest  jsonb;
  v_moved     text[];
BEGIN
  -- THE ROW, MINUS THE PERMITTED COLUMNS, ON BOTH SIDES.
  v_old_rest := to_jsonb(OLD) - v_permitted;
  v_new_rest := to_jsonb(NEW) - v_permitted;

  -- THE EARLY RETURN THAT MAKES THIS FREE, AND IT IS FIRST ON PURPOSE.
  -- Every rename in the product leaves here - including a whole-row write
  -- that names all eight columns and alters only `name` - having done one
  -- jsonb comparison and NOT having called auth.uid().
  --
  -- This is a VALUE comparison, not a SET-clause comparison. See the
  -- header block above; it is the property the shape depends on.
  IF v_new_rest = v_old_rest THEN
    RETURN NEW;
  END IF;

  -- THE EXEMPTION. A write with no end-user session behind it is trusted
  -- code that has already made its own authorization decision: the admin
  -- grant routes on the service role (census W2, W3), a future billing
  -- webhook, this migration's own backfill (W6), handle_new_user (W5),
  -- and every migration after this one. See the header for why this test
  -- and not current_user, session_user or auth.role() - the same four
  -- candidates 091 walked, with the same outcome.
  --
  -- >>> EXEMPT IS NOT THE SAME AS PERMITTED. is_paid is written by W2 and
  -- >>> W3 and is deliberately NOT on the permit list: those two are
  -- >>> service-role callers and pass HERE, before the permit list is ever
  -- >>> consulted. Adding is_paid to v_permitted would additionally let a
  -- >>> BROWSER write it, and the browser is the entire threat model -
  -- >>> every user is an owner of their own organization, so the UPDATE
  -- >>> policy already authorises them to write their own row. THAT EDIT
  -- >>> WOULD DELETE THIS MIGRATION'S ENTIRE EFFECT WHILE APPEARING TO
  -- >>> REFLECT THE CENSUS.
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  -- FROM HERE DOWN: a signed-in caller moved a column that is not on the
  -- permit list. RAISE, never silently revert to OLD. A silently reverted
  -- plan change is a customer who believes they upgraded and a company
  -- that goes on being refused - the same class of quiet wrongness 090 and
  -- 091 both refused for their own columns, delivered to a paying reader.
  SELECT array_agg(k ORDER BY k)
    INTO v_moved
  FROM jsonb_object_keys(v_new_rest) AS k
  WHERE v_new_rest -> k IS DISTINCT FROM v_old_rest -> k;

  RAISE EXCEPTION 'That is not a field you can change.'
    USING ERRCODE = 'LG008',
          DETAIL  = format(
            'organizations.%s may not be written by a browser. Migration 092 guards every column on this table except %s, which is the only one a session client legitimately writes. Only the service role, a database function, or a migration may write the rest. Being an owner or admin of an organization does not permit it: every user is an owner of their own organization, so that role would grant this to everybody.',
            array_to_string(v_moved, ', organizations.'),
            array_to_string(v_permitted, ', ')
          );
END;
$function$;
REVOKE ALL ON FUNCTION public."organizations_guard_columns"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."organizations_guard_columns"() TO service_role;
CREATE OR REPLACE FUNCTION public.partner_access_requests_write_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_vendor CONSTANT text[] := ARRAY['request_message'];
  v_links  CONSTANT text[] := ARRAY['id', 'vendor_org_id', 'lead_org_id'];
  v_agency CONSTANT text[] := ARRAY['status', 'reviewed_at', 'updated_at'];
  v_off    text;
BEGIN
  IF auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  -- Ruling 35, every session: the organization columns are fixed. This closes IN-2.
  IF TG_OP = 'UPDATE' THEN
    v_off := CASE WHEN NEW.created_at    IS DISTINCT FROM OLD.created_at    THEN 'created_at'
                  WHEN NEW.id            IS DISTINCT FROM OLD.id            THEN 'id'
                  WHEN NEW.lead_org_id   IS DISTINCT FROM OLD.lead_org_id   THEN 'lead_org_id'
                  WHEN NEW.vendor_org_id IS DISTINCT FROM OLD.vendor_org_id THEN 'vendor_org_id' END;
    IF v_off IS NOT NULL THEN
      RAISE EXCEPTION 'partner_access_requests.% cannot be changed once the request exists.', v_off
        USING ERRCODE = '42501',
              DETAIL  = 'Who asked, and whom, are fixed for every session (migration 122, ruling 35).';
    END IF;
  END IF;

  -- The agency: a member of lead_org_id (fixed, so before and after are the same).
  IF coalesce(NEW.lead_org_id IN (SELECT public.current_user_org_ids()), false) THEN
    IF TG_OP = 'UPDATE' THEN
      SELECT o.key INTO v_off
        FROM jsonb_each(to_jsonb(OLD) - v_agency) o
        LEFT JOIN jsonb_each(to_jsonb(NEW) - v_agency) n ON n.key = o.key
       WHERE n.value IS DISTINCT FROM o.value
       ORDER BY o.key
       LIMIT 1;
      IF v_off IS NOT NULL THEN
        RAISE EXCEPTION 'An agency cannot change partner_access_requests.%.', v_off
          USING ERRCODE = '42501',
                DETAIL  = 'An agency approves or declines a request: status, reviewed_at and updated_at only (migration 122, ruling 35).';
      END IF;
      IF NEW.status IS DISTINCT FROM OLD.status
         AND (OLD.status IS DISTINCT FROM 'pending' OR NEW.status IS NULL OR NEW.status NOT IN ('approved', 'declined')) THEN
        RAISE EXCEPTION 'An agency can only approve or decline a pending request (% to %).', coalesce(OLD.status, 'NULL'), coalesce(NEW.status, 'NULL')
          USING ERRCODE = '42501',
                DETAIL  = 'partner_access_requests.status moves only pending -> approved or declined (migration 122, ruling 35).';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- Everyone else is a vendor session here.
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'A vendor cannot change an access request once sent.'
      USING ERRCODE = '42501',
            DETAIL  = 'The agency decides it (migration 122, ruling 35).';
  END IF;

  SELECT n.key INTO v_off
    FROM jsonb_each(to_jsonb(NEW) - v_vendor - v_links - 'status'::text - 'reviewed_at'::text
                    - 'created_at'::text - 'updated_at'::text) n
   WHERE n.value <> 'null'::jsonb
   ORDER BY n.key
   LIMIT 1;
  IF v_off IS NULL AND NEW.status IS DISTINCT FROM 'pending' THEN
    v_off := 'status';
  END IF;
  IF v_off IS NULL AND NEW.reviewed_at IS NOT NULL THEN
    v_off := 'reviewed_at';
  END IF;
  IF v_off IS NULL AND NEW.created_at IS DISTINCT FROM now() THEN
    v_off := 'created_at';
  END IF;
  IF v_off IS NULL AND NEW.updated_at IS DISTINCT FROM now() THEN
    v_off := 'updated_at';
  END IF;
  IF v_off IS NOT NULL THEN
    RAISE EXCEPTION 'A vendor cannot set partner_access_requests.%.', v_off
      USING ERRCODE = '42501',
            DETAIL  = 'A vendor''s request is pending, unreviewed, with the default timestamps and its own message (migration 122, ruling 35).';
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."partner_access_requests_write_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."partner_access_requests_write_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.partner_rfp_inbox_link_columns_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_changed   boolean;
  v_trusted   boolean;
  v_line_org  uuid;
  -- Rule (4), ruling O1: the columns a vendor may change. Everything else is refused for a vendor,
  -- including any column added to this table later.
  v_vendor_ok text[] := ARRAY['status', 'updated_at', 'viewed_at', 'partner_intent', 'intent_set_at',
                              'agency_nda_notified_at'];
  v_offending text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_changed := NEW.rfp_line_id IS NOT NULL OR NEW.client_name_released IS NOT NULL;
  ELSE
    v_changed := NEW.rfp_line_id IS DISTINCT FROM OLD.rfp_line_id
              OR NEW.client_name_released IS DISTINCT FROM OLD.client_name_released;
  END IF;

  v_trusted := auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated');

  -- (1) WHO MAY WRITE A LINK COLUMN.
  IF v_changed AND NOT v_trusted THEN
    IF NOT coalesce(NEW.lead_org_id IN (SELECT public.current_user_org_ids()), false)
       OR (TG_OP = 'UPDATE' AND NOT coalesce(OLD.lead_org_id IN (SELECT public.current_user_org_ids()), false)) THEN
      RAISE EXCEPTION 'That is not a field you can change.'
        USING ERRCODE = '42501',
              DETAIL  = 'partner_rfp_inbox.rfp_line_id and client_name_released are written by the lead agency or the service role only (migration 118).';
    END IF;
  END IF;

  -- (2) THE LINE BELONGS TO THE ROW'S LEAD ORGANIZATION.
  IF NEW.rfp_line_id IS NOT NULL
     AND (TG_OP = 'INSERT'
          OR NEW.rfp_line_id IS DISTINCT FROM OLD.rfp_line_id
          OR NEW.lead_org_id IS DISTINCT FROM OLD.lead_org_id) THEN
    SELECT l.lead_org_id INTO v_line_org FROM public.rfp_record_lines l WHERE l.id = NEW.rfp_line_id;
    IF v_line_org IS DISTINCT FROM NEW.lead_org_id THEN
      RAISE EXCEPTION 'That RFP line does not belong to this organization.'
        USING ERRCODE = '23514',
              DETAIL  = 'partner_rfp_inbox.rfp_line_id must reference an rfp_record_lines row with the same lead_org_id, visible to the caller (migration 118).';
    END IF;
  END IF;

  -- (4) THE VENDOR ALLOW-LIST (rulings O1 and O2). Anyone who is not a member of the row's lead
  -- organization before AND after the write, and is not on the trusted path, is a vendor here.
  IF TG_OP = 'UPDATE' AND NOT v_trusted
     AND NOT (coalesce(OLD.lead_org_id IN (SELECT public.current_user_org_ids()), false)
              AND coalesce(NEW.lead_org_id IN (SELECT public.current_user_org_ids()), false)) THEN
    -- O2, the claim: an unclaimed row, claimed for one of the caller's own organizations (099
    -- clause B's test), with claimed_at set in the same update. Never once vendor_org_id is set.
    IF OLD.vendor_org_id IS NULL
       AND coalesce(NEW.vendor_org_id IN (SELECT public.current_user_org_ids()), false)
       AND NEW.claimed_at IS NOT NULL
       AND NEW.claimed_at IS DISTINCT FROM OLD.claimed_at THEN
      v_vendor_ok := v_vendor_ok || ARRAY['vendor_org_id', 'claimed_at'];
    END IF;

    SELECT o.key
      INTO v_offending
      FROM jsonb_each(to_jsonb(OLD) - v_vendor_ok) o
      LEFT JOIN jsonb_each(to_jsonb(NEW) - v_vendor_ok) n ON n.key = o.key
     WHERE n.value IS DISTINCT FROM o.value
     ORDER BY o.key
     LIMIT 1;

    IF v_offending IS NOT NULL THEN
      RAISE EXCEPTION 'A vendor cannot change partner_rfp_inbox.%.', v_offending
        USING ERRCODE = '42501',
              DETAIL  = 'Vendors may change status, updated_at, viewed_at, partner_intent, intent_set_at and agency_nda_notified_at, and may claim an unclaimed row for their own organization (vendor_org_id with claimed_at). Nothing else (migration 118, rulings O1 and O2).';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."partner_rfp_inbox_link_columns_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."partner_rfp_inbox_link_columns_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.partner_rfp_inbox_status_before(p_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT i.status FROM public.partner_rfp_inbox i WHERE i.id = p_id;
$function$;
REVOKE ALL ON FUNCTION public."partner_rfp_inbox_status_before"(p_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."partner_rfp_inbox_status_before"(p_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public."partner_rfp_inbox_status_before"(p_id uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.partner_rfp_inbox_vendor_copy_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_bad text;
BEGIN
  IF NEW.master_rfp_json IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.master_rfp_json IS NOT DISTINCT FROM OLD.master_rfp_json THEN
    RETURN NEW;
  END IF;
  IF jsonb_typeof(NEW.master_rfp_json) <> 'object' THEN
    RAISE EXCEPTION 'A vendor copy must be a JSON object.'
      USING ERRCODE = '23514',
            DETAIL  = 'partner_rfp_inbox.master_rfp_json must be NULL or an object of allow-listed keys (migration 120).';
  END IF;
  SELECT string_agg(k, ', ' ORDER BY k) INTO v_bad
    FROM jsonb_object_keys(NEW.master_rfp_json) k
   WHERE NOT (k = ANY (public.rfp_vendor_copy_keys()));
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'A vendor copy may not carry %.', v_bad
      USING ERRCODE = '23514',
            DETAIL  = 'partner_rfp_inbox.master_rfp_json may hold only public.rfp_vendor_copy_keys() (migration 120; lib/rfp-vendor-copy.ts). The client name and budget go in client_name_released and estimated_budget; the rest of the RFP is on the agency''s record.';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."partner_rfp_inbox_vendor_copy_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."partner_rfp_inbox_vendor_copy_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.partner_rfp_response_private_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_lead uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.response_id IS DISTINCT FROM OLD.response_id
       OR NEW.lead_org_id IS DISTINCT FROM OLD.lead_org_id THEN
      RAISE EXCEPTION 'partner_rfp_response_private.response_id and lead_org_id cannot be changed'
        USING ERRCODE = 'LG109';
    END IF;
    NEW.created_at := OLD.created_at;
    NEW.updated_at := clock_timestamp();
    RETURN NEW;
  END IF;

  -- INSERT. Read under the CALLER's row level security. The caller's lead_org_id is ignored:
  -- the agency key always comes from the parent row.
  SELECT r.lead_org_id INTO v_lead FROM public.partner_rfp_responses r WHERE r.id = NEW.response_id;

  IF v_lead IS NULL THEN
    RAISE EXCEPTION 'partner_rfp_response_private: response_id must be an existing response the caller can see'
      USING ERRCODE = 'LG109';
  END IF;

  NEW.lead_org_id := v_lead;
  NEW.created_at  := now();
  NEW.updated_at  := NEW.created_at;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."partner_rfp_response_private_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."partner_rfp_response_private_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.partner_rfp_response_versions_write_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  -- What a session may choose; the links are tied by the policy; the rest the database sets.
  v_allow  CONSTANT text[] := ARRAY['change_notes'];
  v_links  CONSTANT text[] := ARRAY['id', 'response_id', 'vendor_org_id', 'lead_org_id'];
  v_system CONSTANT text[] := ARRAY['version_number', 'proposal_text', 'budget_proposal', 'timeline_proposal',
                                    'attachments', 'status_at_submission', 'submitted_at', 'created_at'];
  v_status text;
  v_off    text;
BEGIN
  IF auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'A bid version cannot be changed.'
      USING ERRCODE = '42501',
            DETAIL  = 'partner_rfp_response_versions rows are written once, at submission (migration 122).';
  END IF;

  SELECT n.key INTO v_off
    FROM jsonb_each(to_jsonb(NEW) - v_allow - v_links - v_system) n
   WHERE n.value <> 'null'::jsonb
   ORDER BY n.key
   LIMIT 1;
  IF v_off IS NULL AND NEW.status_at_submission IS DISTINCT FROM 'submitted' THEN
    v_off := 'status_at_submission';
  END IF;
  IF v_off IS NULL AND NEW.submitted_at IS DISTINCT FROM now() THEN
    v_off := 'submitted_at';
  END IF;
  IF v_off IS NULL AND NEW.created_at IS DISTINCT FROM now() THEN
    v_off := 'created_at';
  END IF;
  IF v_off IS NOT NULL THEN
    RAISE EXCEPTION 'partner_rfp_response_versions.% is set by the database.', v_off
      USING ERRCODE = '42501',
            DETAIL  = 'A version records a submission: status_at_submission is submitted, and submitted_at and created_at are the default (migration 122).';
  END IF;

  -- The parent, locked: concurrent submits are serialised, and the copy below is of this state.
  SELECT b.status, b.proposal_text, b.budget_proposal, b.timeline_proposal, b.attachments
    INTO v_status, NEW.proposal_text, NEW.budget_proposal, NEW.timeline_proposal, NEW.attachments
    FROM public.partner_rfp_responses b
   WHERE b.id = NEW.response_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That bid could not be found.'
      USING ERRCODE = '42501',
            DETAIL  = 'response_id must name a bid the caller may update (migration 122).';
  END IF;
  -- Ruling 27: the states a submit can leave under 121's ruling S1.
  IF v_status IS NULL OR v_status NOT IN ('submitted', 'shortlisted', 'meeting_requested') THEN
    RAISE EXCEPTION 'A version is recorded only for a submitted bid, not one that is %.', coalesce(v_status, 'without a status')
      USING ERRCODE = '42501',
            DETAIL  = 'The bid must be submitted, shortlisted or meeting_requested (migration 122, ruling 27).';
  END IF;

  -- Ruling 26 (a): the next number, under the parent lock.
  SELECT coalesce(max(v.version_number), 0) + 1 INTO NEW.version_number
    FROM public.partner_rfp_response_versions v
   WHERE v.response_id = NEW.response_id;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."partner_rfp_response_versions_write_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."partner_rfp_response_versions_write_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.partner_rfp_responses_private_columns_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_set text[] := ARRAY[]::text[];
BEGIN
  IF NEW.composite_score         IS NOT NULL THEN v_set := array_append(v_set, 'composite_score'); END IF;
  IF NEW.ai_summary_short        IS NOT NULL THEN v_set := array_append(v_set, 'ai_summary_short'); END IF;
  IF NEW.ai_summary_detailed     IS NOT NULL THEN v_set := array_append(v_set, 'ai_summary_detailed'); END IF;
  IF NEW.ai_summary_generated_at IS NOT NULL THEN v_set := array_append(v_set, 'ai_summary_generated_at'); END IF;

  IF cardinality(v_set) = 0 THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'That is not a field that can be stored on a bid.'
    USING ERRCODE = 'LG110',
          DETAIL  = format(
            'partner_rfp_responses.%s must stay null. Since migration 110 the lead agency''s score and AI summaries live in partner_rfp_response_private, which no vendor can read. This guard refuses every caller, the service role included.',
            array_to_string(v_set, ', partner_rfp_responses.')
          );
END;
$function$;
REVOKE ALL ON FUNCTION public."partner_rfp_responses_private_columns_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."partner_rfp_responses_private_columns_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.partner_rfp_responses_vendor_write_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  -- The vendor content allow-list. Everything else is refused for a vendor, including any column
  -- added to this table later.
  v_content   CONSTANT text[] := ARRAY['proposal_text', 'budget_proposal', 'timeline_proposal', 'attachments',
                                       'payment_terms', 'terms_disclosure', 'business_criteria_responses',
                                       'business_criteria_acknowledgments', 'budget_lines', 'proposal_sections',
                                       'partner_display_name', 'updated_at', 'status'];
  -- Set on a vendor INSERT only; the 079 INSERT policy ties them to the caller's inbox row.
  v_links     CONSTANT text[] := ARRAY['id', 'inbox_item_id', 'vendor_org_id', 'lead_org_id'];
  v_offending text;
BEGIN
  -- 118's trusted path: the service role, migrations, the SQL Editor. Untouched.
  IF auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  -- A member of the row's lead organization, before AND after the write: the agency. Untouched.
  IF coalesce(NEW.lead_org_id IN (SELECT public.current_user_org_ids()), false)
     AND (TG_OP = 'INSERT' OR coalesce(OLD.lead_org_id IN (SELECT public.current_user_org_ids()), false)) THEN
    RETURN NEW;
  END IF;

  -- Everyone else is a vendor session here.
  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS NULL OR NEW.status NOT IN ('draft', 'submitted') THEN
      RAISE EXCEPTION 'A vendor can create a bid only as a draft or submitted, not %.', coalesce(NEW.status, 'NULL')
        USING ERRCODE = '42501',
              DETAIL  = 'partner_rfp_responses.status is the agency''s once the bid is submitted (migration 121, ruling S1).';
    END IF;

    SELECT n.key INTO v_offending
      FROM jsonb_each(to_jsonb(NEW) - v_content - v_links - 'created_at'::text) n
     WHERE n.value <> 'null'::jsonb
     ORDER BY n.key
     LIMIT 1;
    IF v_offending IS NULL AND NEW.created_at IS DISTINCT FROM now() THEN
      v_offending := 'created_at';
    END IF;
    IF v_offending IS NOT NULL THEN
      RAISE EXCEPTION 'A vendor cannot set partner_rfp_responses.%.', v_offending
        USING ERRCODE = '42501',
              DETAIL  = 'A vendor''s new bid may carry its own content and its inbox link only. Feedback, action timestamps, submitted_at and created_at are not a vendor''s (migration 121).';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE. S1: a final bid (awarded, declined, or a status S1 does not name) is not edited at all.
  IF OLD.status IS NULL OR OLD.status NOT IN ('draft', 'submitted', 'under_review', 'shortlisted', 'meeting_requested') THEN
    RAISE EXCEPTION 'This bid is %, so it can no longer be edited.', coalesce(OLD.status, 'without a status')
      USING ERRCODE = '42501',
            DETAIL  = 'Vendors cannot change an awarded or declined bid (migration 121, ruling S1).';
  END IF;

  -- S1: a vendor never sets an agency-set or final status.
  IF NEW.status IS DISTINCT FROM OLD.status AND (NEW.status IS NULL OR NEW.status NOT IN ('draft', 'submitted')) THEN
    RAISE EXCEPTION 'A vendor cannot set a bid''s status to %.', coalesce(NEW.status, 'NULL')
      USING ERRCODE = '42501',
            DETAIL  = 'Vendors move a bid only between draft and submitted. Every other status is the agency''s (migration 121, ruling S1).';
  END IF;

  -- Deny by default: nothing outside the content allow-list changes.
  SELECT o.key INTO v_offending
    FROM jsonb_each(to_jsonb(OLD) - v_content) o
    LEFT JOIN jsonb_each(to_jsonb(NEW) - v_content) n ON n.key = o.key
   WHERE n.value IS DISTINCT FROM o.value
   ORDER BY o.key
   LIMIT 1;
  IF v_offending IS NOT NULL THEN
    RAISE EXCEPTION 'A vendor cannot change partner_rfp_responses.%.', v_offending
      USING ERRCODE = '42501',
            DETAIL  = 'Vendors may change their bid content (proposal, budget, timeline, attachments, terms, criteria responses, budget lines, sections, display name, updated_at) and status under ruling S1. Nothing else (migration 121).';
  END IF;

  -- S1: the agency's status is kept. Changes requested moves only on a resubmission.
  IF OLD.status = 'under_review' THEN
    IF NEW.status IS DISTINCT FROM 'submitted' THEN
      NEW.status := OLD.status;
    END IF;
  ELSIF OLD.status IN ('shortlisted', 'meeting_requested') THEN
    NEW.status := OLD.status;
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."partner_rfp_responses_vendor_write_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."partner_rfp_responses_vendor_write_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.partner_status_updates_write_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  -- The vendor content allow-list, and the links the chain below ties together.
  v_allow     CONSTANT text[] := ARRAY['status', 'budget_status', 'completion_pct', 'notes', 'updated_at'];
  v_links     CONSTANT text[] := ARRAY['id', 'project_assignment_id', 'project_id', 'partnership_id'];
  v_lead_new  uuid;
  v_lead_old  uuid;
  v_pa_status text;
  v_ps_status text;
  v_ps_lead   uuid;
  v_off       text;
BEGIN
  IF auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  SELECT pr.org_id INTO v_lead_new FROM public.projects pr WHERE pr.id = NEW.project_id;
  IF TG_OP = 'UPDATE' THEN
    SELECT pr.org_id INTO v_lead_old FROM public.projects pr WHERE pr.id = OLD.project_id;
  END IF;

  -- The agency (it resolves). Untouched.
  IF coalesce(v_lead_new IN (SELECT public.current_user_org_ids()), false)
     AND (TG_OP = 'INSERT' OR coalesce(v_lead_old IN (SELECT public.current_user_org_ids()), false)) THEN
    RETURN NEW;
  END IF;

  -- Ruling 22 (a): a vendor's status update is never edited. The policy stays, so this is loud.
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'A posted status update cannot be changed.'
      USING ERRCODE = '42501',
            DETAIL  = 'Post a new status update instead (migration 122, ruling 22).';
  END IF;

  SELECT n.key INTO v_off
    FROM jsonb_each(to_jsonb(NEW) - v_allow - v_links - 'is_resolved'::text - 'created_at'::text) n
   WHERE n.value <> 'null'::jsonb
   ORDER BY n.key
   LIMIT 1;
  IF v_off IS NULL AND NEW.is_resolved IS DISTINCT FROM false THEN
    v_off := 'is_resolved';
  END IF;
  IF v_off IS NULL AND NEW.created_at IS DISTINCT FROM now() THEN
    v_off := 'created_at';
  END IF;
  IF v_off IS NOT NULL THEN
    RAISE EXCEPTION 'A vendor cannot set partner_status_updates.%.', v_off
      USING ERRCODE = '42501',
            DETAIL  = 'A vendor posts status, budget status, completion and notes; is_resolved is false and created_at is the default (migration 122).';
  END IF;

  -- One chain: the assignment is on this project and partnership, the partnership is the caller's,
  -- and it is led by the project's organization.
  SELECT pa.status, p.status, p.lead_org_id INTO v_pa_status, v_ps_status, v_ps_lead
    FROM public.project_assignments pa
    JOIN public.partnerships p ON p.id = pa.partnership_id
   WHERE pa.id = NEW.project_assignment_id
     AND pa.project_id = NEW.project_id
     AND pa.partnership_id = NEW.partnership_id
     AND p.vendor_org_id IN (SELECT public.current_user_org_ids());
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A status update must be on your own assignment on that project.'
      USING ERRCODE = '42501',
            DETAIL  = 'project_assignment_id, project_id and partnership_id must name one assignment of the caller''s partnership, led by the project''s organization (migration 122).';
  END IF;
  IF v_pa_status IS DISTINCT FROM 'awarded' THEN
    RAISE EXCEPTION 'Status updates are posted on awarded work only.'
      USING ERRCODE = '42501',
            DETAIL  = format('The assignment is %s; it must be awarded (migration 122, ruling 20).', coalesce(v_pa_status, 'NULL'));
  END IF;
  -- Migration 126: a vendor no longer reads public.projects, so the project's organization comes from the
  -- one function that shows a vendor its awarded projects. The rule is 122's, unchanged: the project
  -- belongs to the partnership's lead. No row means it does not, and the write is refused.
  SELECT (v ->> 'org_id')::uuid INTO v_lead_new FROM public.vendor_awarded_projects(ARRAY[NEW.project_id]) v;
  IF v_lead_new IS NULL OR v_ps_lead IS DISTINCT FROM v_lead_new THEN
    RAISE EXCEPTION 'A status update must be on your own assignment on that project.'
      USING ERRCODE = '42501',
            DETAIL  = 'project_assignment_id, project_id and partnership_id must name one assignment of the caller''s partnership, led by the project''s organization (migration 122).';
  END IF;
  IF v_ps_status = 'removed' THEN
    RAISE EXCEPTION 'This partnership was removed, so it cannot post status updates.'
      USING ERRCODE = '42501',
            DETAIL  = 'partnerships.status is removed (migration 122, ruling 21).';
  END IF;
  -- Ruling 23 (a): the agency UI marks notes with this prefix as "Agency set".
  IF left(ltrim(coalesce(NEW.notes, '')), 17) = '[Agency override]' THEN
    RAISE EXCEPTION 'Notes cannot start with [Agency override].'
      USING ERRCODE = '42501',
            DETAIL  = 'That prefix marks an agency-set status (migration 122, ruling 23).';
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."partner_status_updates_write_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."partner_status_updates_write_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.partner_vouch_count(p_partner_id uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT count(*)::bigint
  FROM public.partner_vouches v
  WHERE v.vendor_org_id = p_partner_id;
$function$;
REVOKE ALL ON FUNCTION public."partner_vouch_count"(p_partner_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."partner_vouch_count"(p_partner_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public."partner_vouch_count"(p_partner_id uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.partner_vouch_counts(p_partner_ids uuid[])
 RETURNS TABLE(vendor_org_id uuid, vouch_count bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT v.vendor_org_id, count(*)::bigint AS vouch_count
  FROM public.partner_vouches v
  WHERE v.vendor_org_id = ANY (p_partner_ids)
  GROUP BY v.vendor_org_id;
$function$;
REVOKE ALL ON FUNCTION public."partner_vouch_counts"(p_partner_ids uuid[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."partner_vouch_counts"(p_partner_ids uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public."partner_vouch_counts"(p_partner_ids uuid[]) TO service_role;
CREATE OR REPLACE FUNCTION public.partnership_owners_guard_membership()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_lead_org_id uuid;
BEGIN
  -- The same early return 097 carries: an UPDATE that moves neither
  -- identity column cannot break the invariant. This table has no
  -- UPDATE policy, so on the ordinary path nothing reaches here as an
  -- UPDATE at all; the branch exists for service_role and for migrations.
  IF TG_OP = 'UPDATE'
     AND NEW.user_id        IS NOT DISTINCT FROM OLD.user_id
     AND NEW.partnership_id IS NOT DISTINCT FROM OLD.partnership_id THEN
    RETURN NEW;
  END IF;

  -- NO NULL user_id EARLY RETURN, and none is needed: this column is NOT
  -- NULL and its foreign key CASCADEs rather than SET NULLs, so unlike
  -- project_leads there is no path that writes a NULL here.

  -- THE LEAD SIDE, AND ONLY THE LEAD SIDE. Reading vendor_org_id here
  -- would let a vendor's member pass this guard on the agency's record.
  SELECT p.lead_org_id INTO v_lead_org_id
  FROM public.partnerships p
  WHERE p.id = NEW.partnership_id;

  -- No such partnership. Say nothing and let the foreign key raise 23503
  -- a moment later, which is the accurate error. 097's guard does the
  -- same for the same reason.
  IF v_lead_org_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- THE INVARIANT. Membership of the PERSON NAMED IN THE ROW, not of the
  -- caller. Nothing above or below reads auth.uid().
  IF NOT EXISTS (
    SELECT 1 FROM public.org_members m
    WHERE m.user_id = NEW.user_id
      AND m.org_id  = v_lead_org_id
  ) THEN
    RAISE EXCEPTION 'That person is not on the team that owns this vendor relationship.'
      USING ERRCODE = 'LG012';
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."partnership_owners_guard_membership"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."partnership_owners_guard_membership"() TO service_role;
CREATE OR REPLACE FUNCTION public.partnership_private_notes_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_lead uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.partnership_id IS DISTINCT FROM OLD.partnership_id
       OR NEW.lead_org_id IS DISTINCT FROM OLD.lead_org_id THEN
      RAISE EXCEPTION 'partnership_private_notes.partnership_id and lead_org_id cannot be changed'
        USING ERRCODE = 'LG105';
    END IF;
    RETURN NEW;
  END IF;

  -- INSERT. Read under the CALLER's row level security: an agency member sees only the
  -- partnerships its own organizations lead, so a partnership it does not lead is "not found".
  SELECT p.lead_org_id INTO v_lead FROM public.partnerships p WHERE p.id = NEW.partnership_id;

  IF v_lead IS NULL OR v_lead IS DISTINCT FROM NEW.lead_org_id THEN
    RAISE EXCEPTION 'partnership_private_notes: lead_org_id must be the lead organization of an existing partnership the caller can see'
      USING ERRCODE = 'LG105';
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."partnership_private_notes_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."partnership_private_notes_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.partnership_private_reliability_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_lead uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.partnership_id IS DISTINCT FROM OLD.partnership_id
       OR NEW.lead_org_id IS DISTINCT FROM OLD.lead_org_id THEN
      RAISE EXCEPTION 'partnership_private_reliability.partnership_id and lead_org_id cannot be changed'
        USING ERRCODE = 'LG107';
    END IF;
    RETURN NEW;
  END IF;

  -- INSERT. Read under the CALLER's row level security: an agency member sees only the
  -- partnerships its own organizations lead, so a partnership it does not lead is "not found".
  SELECT p.lead_org_id INTO v_lead FROM public.partnerships p WHERE p.id = NEW.partnership_id;

  IF v_lead IS NULL OR v_lead IS DISTINCT FROM NEW.lead_org_id THEN
    RAISE EXCEPTION 'partnership_private_reliability: lead_org_id must be the lead organization of an existing partnership the caller can see'
      USING ERRCODE = 'LG107';
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."partnership_private_reliability_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."partnership_private_reliability_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.partnerships_guard_identity_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  -- THE PERMIT LIST. THE ONLY PLACE IT EXISTS IN THIS FUNCTION.
  -- Reconciled against the LIVE 24-column table on 2026-08-21, not against
  -- the migration files - see THE RECONCILIATION in this file's header.
  --
  -- FIVE ENTRIES, EACH WITH A NAMED VENDOR-SESSION WRITER: W1, W2, W3, W4
  -- and W5 in the header. Nothing is on this list without one.
  --
  -- contact_name, company_name, phone and website WERE briefly here, left
  -- permitted while OPEN-093-1 was open. GREG RULED ON 2026-08-25: guard
  -- them. They are gone from this array and are therefore guarded by
  -- omission - see WHY REMOVAL IS SYMMETRIC WITH ADDITION in the header for
  -- why that is a fact about jsonb subtraction and not a hope.
  v_vendor_permitted CONSTANT text[] := ARRAY[
    'status',
    'accepted_at',
    'updated_at',
    'payment_terms_requests',
    'vendor_org_id'
  ];
  v_permitted text[];
  v_old_rest  jsonb;
  v_new_rest  jsonb;
  v_moved     text[];
BEGIN
  -- ===== 087:606-648 BEGINS. DO NOT EDIT WITHOUT DIFFING 087. =====

  -- HOLE 5 AND 6. lead_org_id is immutable. A vendor holding one real
  -- partnership must not be able to repoint it at an organization it has
  -- no relationship with and become that organization's commercial
  -- counterparty. No write path anywhere updates this column.
  IF NEW.lead_org_id IS DISTINCT FROM OLD.lead_org_id THEN
    RAISE EXCEPTION
      'partnerships.lead_org_id is immutable (attempted % -> %)',
      OLD.lead_org_id, NEW.lead_org_id
      USING ERRCODE = '42501';
  END IF;

  -- THE VALUE -> NULL RESIDUAL. The transition block below is entered only
  -- when the new value IS NOT NULL, so clearing a linked vendor back to
  -- NULL falls straight through it - and a cleared row is then a ghost row
  -- again, relinkable to any organization by the claim path. vendor_org_id
  -- is pinned in both directions or it is not pinned. No writer in this
  -- repository clears it: all four sites that write NULL are INSERTs.
  IF OLD.vendor_org_id IS NOT NULL AND NEW.vendor_org_id IS NULL THEN
    RAISE EXCEPTION
      'partnerships.vendor_org_id cannot be cleared once set (attempted % -> NULL)',
      OLD.vendor_org_id
      USING ERRCODE = '42501';
  END IF;

  IF NEW.vendor_org_id IS DISTINCT FROM OLD.vendor_org_id
     AND NEW.vendor_org_id IS NOT NULL THEN

    -- Repointing an already-linked vendor is refused outright. Every
    -- writer already guards on the old value being null; none of them
    -- needs this and an appearance of it is a defect worth surfacing.
    IF OLD.vendor_org_id IS NOT NULL THEN
      RAISE EXCEPTION
        'partnerships.vendor_org_id cannot be repointed once set (attempted % -> %)',
        OLD.vendor_org_id, NEW.vendor_org_id
        USING ERRCODE = '42501';
    END IF;

    -- HOLE 3. The insert-a-ghost-then-update bypass. Without this line the
    -- new INSERT policy above is decorative.
    IF NOT public.org_has_member_with_email(NEW.vendor_org_id, NEW.partner_email) THEN
      RAISE EXCEPTION
        'partnerships.vendor_org_id % has no member whose email matches partner_email %',
        NEW.vendor_org_id, NEW.partner_email
        USING ERRCODE = '23514';
    END IF;
  END IF;

  -- ===== 087:606-648 ENDS. 093 ADDS EVERYTHING BELOW. =====

  -- THE CLAIM TRANSITION WIDENS THE LIST BY EXACTLY ONE COLUMN, and only
  -- on the write that performs it. W4 and W5 set profile_status = 'active'
  -- in the same statement that links the vendor. Afterwards the column is
  -- guarded again, because 'removed' is how an agency hides a row from its
  -- own pool and a claimed vendor must not be able to write it.
  --
  -- The condition is the SAME transition 087's block above already
  -- authorised: by the time this line runs, a NULL -> value move has
  -- passed org_has_member_with_email(). This does not re-authorise
  -- anything, it only decides which columns may travel with it.
  v_permitted := v_vendor_permitted;
  IF OLD.vendor_org_id IS NULL AND NEW.vendor_org_id IS NOT NULL THEN
    v_permitted := v_permitted || ARRAY['profile_status'];
  END IF;

  -- THE ROW, MINUS THE PERMITTED COLUMNS, ON BOTH SIDES.
  v_old_rest := to_jsonb(OLD) - v_permitted;
  v_new_rest := to_jsonb(NEW) - v_permitted;

  -- EXIT 1. NOTHING GUARDED MOVED. Every legitimate vendor write leaves
  -- here, including a whole-row read-modify-write that names all
  -- twenty-six columns and alters only `status`. One jsonb comparison,
  -- no auth.uid() call, no query.
  --
  -- This is a VALUE comparison, not a SET-clause comparison. See THE
  -- SHAPE in the header; it is the property this whole design depends on.
  IF v_new_rest = v_old_rest THEN
    RETURN NEW;
  END IF;

  -- EXIT 2. NO END-USER SESSION. The service role, a database function,
  -- this migration, and every migration after it. Trusted code that has
  -- already made its own authorization decision.
  --
  -- >>> EXEMPT IS NOT THE SAME AS PERMITTED. The service-role writers
  -- >>> named in THE RECONCILIATION write partnership_notes and profile_status
  -- >>> and those are deliberately NOT on the permit list: those callers
  -- >>> pass HERE, before the list is ever consulted. Adding their columns
  -- >>> to v_vendor_permitted would additionally let a BROWSER write them,
  -- >>> and the browser is the entire threat model.
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  -- EXIT 3. THE CALLER IS THE LEAD AGENCY. Their writes are authorised by
  -- "Agencies can update their partnerships" and this guard is about the
  -- vendor side.
  --
  -- OLD.lead_org_id, not NEW: the first block in this function has already
  -- refused any write that moved it, so the two are equal here, and OLD is
  -- the value that says who the caller was before the write.
  --
  -- IN (SELECT fn()), never = ANY. House convention: the six
  -- current_user_* helpers return SETOF uuid.
  IF OLD.lead_org_id IN (SELECT public.current_user_org_ids()) THEN
    RETURN NEW;
  END IF;

  -- FROM HERE DOWN: a signed-in caller who is not the lead agency moved a
  -- column that is not on the permit list. That is the vendor. RAISE,
  -- never silently revert to OLD - an RLS update that matches no row
  -- returns HTTP 200 with no error and this project has lost real
  -- behaviour to exactly that five times.
  SELECT array_agg(k ORDER BY k)
    INTO v_moved
  FROM jsonb_object_keys(v_new_rest) AS k
  WHERE v_new_rest -> k IS DISTINCT FROM v_old_rest -> k;

  RAISE EXCEPTION 'That is not a field you can change on this partnership.'
    USING ERRCODE = 'LG009',
          DETAIL  = format(
            'partnerships.%s may not be written by the vendor on the partnership. Migration 093 guards every column on this table except %s, plus profile_status on the claim transition. The lead agency, the service role, a database function and a migration may all write the rest.',
            array_to_string(v_moved, ', partnerships.'),
            array_to_string(v_permitted, ', ')
          );
END;
$function$;
REVOKE ALL ON FUNCTION public."partnerships_guard_identity_columns"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."partnerships_guard_identity_columns"() TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."partnerships_guard_identity_columns"() TO anon;
GRANT EXECUTE ON FUNCTION public."partnerships_guard_identity_columns"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."partnerships_guard_identity_columns"() TO service_role;
CREATE OR REPLACE FUNCTION public.partnerships_guard_status_transition()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  -- EXIT 1. Nothing this trigger governs moved.
  IF NEW.status IS NOT DISTINCT FROM OLD.status
     AND NEW.accepted_at IS NOT DISTINCT FROM OLD.accepted_at THEN
    RETURN NEW;
  END IF;

  -- EXIT 2. No end-user session: service role, SECURITY DEFINER function,
  -- migration, SQL Editor.
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  -- EXIT 3. The lead agency owns the lifecycle.
  IF OLD.lead_org_id IN (SELECT public.current_user_org_ids()) THEN
    RETURN NEW;
  END IF;

  -- EXIT 4. ACCEPT. Read from OLD, never from the statement.
  IF OLD.status = 'pending' AND NEW.status = 'active' THEN
    RETURN NEW;
  END IF;

  -- EXIT 5. DECLINE. accepted_at must not move.
  IF OLD.status = 'pending'
     AND NEW.status = 'terminated'
     AND NEW.accepted_at IS NOT DISTINCT FROM OLD.accepted_at THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION
    'partnerships.status and accepted_at may be changed by a vendor only to accept or decline a pending invitation (attempted status % -> %, accepted_at % -> %)',
    OLD.status, NEW.status, OLD.accepted_at, NEW.accepted_at
    USING ERRCODE = '42501',
          DETAIL  = 'Migration 102. A vendor session may only accept (pending -> active) or decline (pending -> terminated, accepted_at unchanged). Suspending, terminating, reinstating and re-inviting belong to the lead agency.';
END;
$function$;
REVOKE ALL ON FUNCTION public."partnerships_guard_status_transition"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."partnerships_guard_status_transition"() TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."partnerships_guard_status_transition"() TO anon;
GRANT EXECUTE ON FUNCTION public."partnerships_guard_status_transition"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."partnerships_guard_status_transition"() TO service_role;
CREATE OR REPLACE FUNCTION public.partnerships_reliability_columns_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_set text[] := ARRAY[]::text[];
BEGIN
  IF NEW.reliability_summary              IS NOT NULL THEN v_set := array_append(v_set, 'reliability_summary'); END IF;
  IF NEW.reliability_summary_generated_at IS NOT NULL THEN v_set := array_append(v_set, 'reliability_summary_generated_at'); END IF;

  IF cardinality(v_set) = 0 THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'That is not a field that can be stored on a partnership.'
    USING ERRCODE = 'LG114',
          DETAIL  = format(
            'partnerships.%s must stay null. Since migrations 107/108 the agency''s reliability summary lives in partnership_private_reliability, which no vendor can read. This guard refuses every caller, the service role included.',
            array_to_string(v_set, ', partnerships.')
          );
END;
$function$;
REVOKE ALL ON FUNCTION public."partnerships_reliability_columns_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."partnerships_reliability_columns_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.profiles_guard_active_org()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  -- THE EARLY RETURN THAT MAKES THIS FREE. Every UPDATE on profiles that
  -- does not move this column - which today is every UPDATE on profiles
  -- in the entire product - leaves here, having done one comparison. A
  -- read-modify-write that sends the same value back is IS NOT DISTINCT
  -- FROM and leaves here too.
  IF NEW.active_org_id IS NOT DISTINCT FROM OLD.active_org_id THEN
    RETURN NEW;
  END IF;

  -- Clearing the hint is always allowed. It is what the FK's ON DELETE
  -- SET NULL does when an organization is deleted, and refusing it would
  -- turn deleting an organization into an error nobody could explain.
  -- Null means "never chosen", which is a state, not a claim.
  IF NEW.active_org_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- THE INVARIANT. Membership of the ROW OWNER, not of the caller: this
  -- is a fact about the row, so it holds for a session client, for
  -- service_role, for a migration and for the SQL Editor alike. Nothing
  -- here reads auth.uid(), which is what makes it independent of who is
  -- connected.
  --
  -- It raises rather than silently reverting to OLD. A silent revert
  -- would leave the caller believing they had switched company while
  -- every subsequent write went to the other one - which is the exact
  -- misattribution this whole module exists to prevent, delivered
  -- quietly.
  IF NOT EXISTS (
    SELECT 1 FROM public.org_members m
    WHERE m.user_id = NEW.id
      AND m.org_id  = NEW.active_org_id
  ) THEN
    RAISE EXCEPTION 'That is not an organization you belong to.'
      USING ERRCODE = 'LG005';
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."profiles_guard_active_org"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."profiles_guard_active_org"() TO service_role;
CREATE OR REPLACE FUNCTION public.profiles_guard_authority_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  -- THE EARLY RETURN THAT MAKES THIS FREE, AND IT IS FIRST ON PURPOSE.
  -- Every UPDATE on profiles that does not move one of these five - which
  -- today is 25 of the 30 writers in the census, including every settings
  -- save and every portal switch - leaves here having done five
  -- comparisons and NOT having called auth.uid(). The common path is a
  -- browser saving a profile and it should not pay for the caller test.
  --
  -- IS NOT DISTINCT FROM, never <>: a read-modify-write that sends the
  -- same value back must pass, and null <> null is null, which is not
  -- true, which would fall through to the refusal. Both settings forms
  -- send whole payloads read from the row, so this is the normal case and
  -- not an edge one.
  --
  -- THE AUTHORITY SET, PLACE 1 OF 2. See the ROT instruction in the
  -- header before adding to it.
  IF  NEW.is_paid          IS NOT DISTINCT FROM OLD.is_paid
  AND NEW.is_admin         IS NOT DISTINCT FROM OLD.is_admin
  AND NEW.demo_access      IS NOT DISTINCT FROM OLD.demo_access
  AND NEW.email            IS NOT DISTINCT FROM OLD.email
  AND NEW.linked_agency_id IS NOT DISTINCT FROM OLD.linked_agency_id
  THEN
    RETURN NEW;
  END IF;

  -- THE EXEMPTION. A write with no end-user session behind it is trusted
  -- code that has already made its own authorization decision: the two
  -- admin routes on the service role, handle_new_user's ON CONFLICT DO
  -- UPDATE, this migration, and every migration after it. See the header
  -- for why this test and not current_user, session_user or auth.role().
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  -- FROM HERE DOWN: a signed-in caller moved a guarded column. RAISE,
  -- never silently revert to OLD. A silent revert would leave a browser
  -- believing it had been granted access while every gate went on
  -- refusing - which is the same class of quiet wrongness 090 refused for
  -- its own column, delivered to a different reader.
  --
  -- THE AUTHORITY SET, PLACE 2 OF 2. Same order as the chain above.
  -- Every DETAIL below is a FIXED LITERAL. No value is ever interpolated
  -- into any of them - see the oracle assessment in the header.
  IF NEW.is_paid IS DISTINCT FROM OLD.is_paid THEN
    RAISE EXCEPTION 'That is not a field you can change.'
      USING ERRCODE = 'LG007',
            DETAIL  = 'profiles.is_paid is an authority column guarded by migration 091. Only the service role, a database function, or a migration may write it.';
  END IF;

  IF NEW.is_admin IS DISTINCT FROM OLD.is_admin THEN
    RAISE EXCEPTION 'That is not a field you can change.'
      USING ERRCODE = 'LG007',
            DETAIL  = 'profiles.is_admin is an authority column guarded by migration 091. Only the service role, a database function, or a migration may write it.';
  END IF;

  IF NEW.demo_access IS DISTINCT FROM OLD.demo_access THEN
    RAISE EXCEPTION 'That is not a field you can change.'
      USING ERRCODE = 'LG007',
            DETAIL  = 'profiles.demo_access is an authority column guarded by migration 091. Only the service role, a database function, or a migration may write it.';
  END IF;

  IF NEW.email IS DISTINCT FROM OLD.email THEN
    RAISE EXCEPTION 'That is not a field you can change.'
      USING ERRCODE = 'LG007',
            DETAIL  = 'profiles.email is an authority column guarded by migration 091. It is read by current_user_email() and compared against invitation addresses by accept_org_invitation(). Only the service role, a database function, or a migration may write it.';
  END IF;

  IF NEW.linked_agency_id IS DISTINCT FROM OLD.linked_agency_id THEN
    RAISE EXCEPTION 'That is not a field you can change.'
      USING ERRCODE = 'LG007',
            DETAIL  = 'profiles.linked_agency_id is an authority column guarded by migration 091. Only the service role, a database function, or a migration may write it.';
  END IF;

  -- UNREACHABLE BY CONSTRUCTION: the early return covers every case where
  -- none of the five moved, and the five blocks above cover every case
  -- where one did. It is here so that adding a column to the chain above
  -- and forgetting to add its RAISE below fails LOUDLY rather than
  -- silently permitting the write.
  RAISE EXCEPTION 'That is not a field you can change.'
    USING ERRCODE = 'LG007',
          DETAIL  = 'A guarded column on profiles moved but migration 091 has no refusal for it. The authority set in profiles_guard_authority_columns() is out of step with itself - see the ROT instruction in 091_profiles_column_guard.sql.';
END;
$function$;
REVOKE ALL ON FUNCTION public."profiles_guard_authority_columns"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."profiles_guard_authority_columns"() TO service_role;
CREATE OR REPLACE FUNCTION public.profiles_guard_role_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_marker text;
BEGIN
  -- THE EARLY RETURN. Every settings save and every write that leaves the three alone.
  IF  NEW.role           IS NOT DISTINCT FROM OLD.role
  AND NEW.secondary_role IS NOT DISTINCT FROM OLD.secondary_role
  AND NEW.active_role    IS NOT DISTINCT FROM OLD.active_role
  THEN
    RETURN NEW;
  END IF;

  -- 091's EXEMPTION: no end-user session (service role, migrations, SQL Editor,
  -- handle_new_user). Trusted code that has made its own decision.
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role THEN
    RAISE EXCEPTION 'That is not a field you can change.'
      USING ERRCODE = 'LG113',
            DETAIL  = 'profiles.role is guarded by migration 113. Only the service role or a migration may write it.';
  END IF;

  IF NEW.secondary_role IS DISTINCT FROM OLD.secondary_role THEN
    RAISE EXCEPTION 'That is not a field you can change.'
      USING ERRCODE = 'LG113',
            DETAIL  = 'profiles.secondary_role is guarded by migration 113. Only the service role or a migration may write it.';
  END IF;

  -- active_role moved, from a session. Only set_active_role() may do that, and only for the
  -- caller's own row: the transaction-local marker it sets must name both.
  v_marker := current_setting('ligament.set_active_role', true);
  IF v_marker IS NULL OR v_marker = '' OR v_marker <> v_uid::text OR NEW.id <> v_uid THEN
    RAISE EXCEPTION 'Use the portal switch to change portal.'
      USING ERRCODE = 'LG113',
            DETAIL  = 'profiles.active_role is guarded by migration 113. A session may change it only through public.set_active_role(text).';
  END IF;

  -- 090's ROW INVARIANT, for the row owner, whoever got here.
  IF NEW.active_role = 'agency' AND NOT EXISTS (
       SELECT 1 FROM public.org_members m JOIN public.organizations o ON o.id = m.org_id
        WHERE m.user_id = NEW.id AND o.is_lead_agency AND o.is_paid) THEN
    RAISE EXCEPTION 'Agency access requires a paid lead-agency account.' USING ERRCODE = 'LG11A';
  END IF;
  IF NEW.active_role = 'partner' AND NOT EXISTS (
       SELECT 1 FROM public.org_members m JOIN public.organizations o ON o.id = m.org_id
        WHERE m.user_id = NEW.id AND o.is_vendor) THEN
    RAISE EXCEPTION 'Vendor mode is available to members of a vendor company.' USING ERRCODE = 'LG11B';
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."profiles_guard_role_columns"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."profiles_guard_role_columns"() TO service_role;
CREATE OR REPLACE FUNCTION public.project_assignments_write_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  -- The vendor allow-list (ruling 4 (B)). Everything else is refused for a vendor, including
  -- awarded_at, invited_at, notes and responded_at (ruling 7), and any column added later.
  v_allow    CONSTANT text[] := ARRAY['status', 'updated_at'];
  v_lead     uuid;
  v_proj_org uuid;
  v_off      text;
BEGIN
  -- 118's trusted path: the service role, migrations, the SQL Editor. Untouched.
  IF auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  -- Ruling 5 (a), every session, the agency included: the link columns are fixed once inserted.
  IF TG_OP = 'UPDATE' THEN
    v_off := CASE WHEN NEW.created_at     IS DISTINCT FROM OLD.created_at     THEN 'created_at'
                  WHEN NEW.id             IS DISTINCT FROM OLD.id             THEN 'id'
                  WHEN NEW.partnership_id IS DISTINCT FROM OLD.partnership_id THEN 'partnership_id'
                  WHEN NEW.project_id     IS DISTINCT FROM OLD.project_id     THEN 'project_id' END;
    IF v_off IS NOT NULL THEN
      RAISE EXCEPTION 'project_assignments.% cannot be changed once the assignment exists.', v_off
        USING ERRCODE = '42501',
              DETAIL  = 'An assignment''s project, partnership and creation time are fixed for every session, the agency included (migration 122, ruling 5).';
    END IF;
  END IF;

  SELECT p.lead_org_id INTO v_lead FROM public.partnerships p WHERE p.id = NEW.partnership_id;

  -- Ruling 5 (a), every session: a new assignment's project belongs to the partnership's lead.
  IF TG_OP = 'INSERT' THEN
    SELECT pr.org_id INTO v_proj_org FROM public.projects pr WHERE pr.id = NEW.project_id;
    IF v_lead IS NULL OR v_proj_org IS NULL OR v_proj_org <> v_lead THEN
      RAISE EXCEPTION 'That project does not belong to the partnership''s lead agency.'
        USING ERRCODE = '42501',
              DETAIL  = 'project_assignments: projects.org_id of project_id must equal partnerships.lead_org_id of partnership_id, both visible to the caller (migration 122, ruling 5).';
    END IF;
  END IF;

  -- A member of the partnership's lead organization: the agency. The partnership is fixed, so
  -- before and after are the same organization.
  IF coalesce(v_lead IN (SELECT public.current_user_org_ids()), false) THEN
    RETURN NEW;
  END IF;

  -- Everyone else is a vendor session here.
  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'A vendor cannot create a project assignment.'
      USING ERRCODE = '42501',
            DETAIL  = 'Assignments are created by the lead agency (migration 122).';
  END IF;

  SELECT o.key INTO v_off
    FROM jsonb_each(to_jsonb(OLD) - v_allow) o
    LEFT JOIN jsonb_each(to_jsonb(NEW) - v_allow) n ON n.key = o.key
   WHERE n.value IS DISTINCT FROM o.value
   ORDER BY o.key
   LIMIT 1;
  IF v_off IS NOT NULL THEN
    RAISE EXCEPTION 'A vendor cannot change project_assignments.%.', v_off
      USING ERRCODE = '42501',
            DETAIL  = 'A vendor may change only status and updated_at on its assignment (migration 122, rulings 4 and 7).';
  END IF;

  -- Withdrawn belongs to the agency: a vendor can neither set it nor move out of it. RECOMMENDED,
  -- OWNER CONFIRMATION REQUIRED BEFORE APPLY. The next rule refuses the same writes; this one says why.
  IF OLD.status = 'withdrawn' OR NEW.status = 'withdrawn' THEN
    RAISE EXCEPTION 'Only the lead agency can withdraw an assignment or change a withdrawn one.'
      USING ERRCODE = '42501',
            DETAIL  = 'The status withdrawn is the agency''s to set and to leave (migration 122).';
  END IF;

  -- Rulings 4 (B) and 8: the only vendor move is from invited, to accepted or declined.
  IF OLD.status IS DISTINCT FROM 'invited' OR NEW.status IS NULL OR NEW.status NOT IN ('accepted', 'declined') THEN
    RAISE EXCEPTION 'A vendor can only accept or decline an invitation, not move an assignment from % to %.',
      coalesce(OLD.status, 'NULL'), coalesce(NEW.status, 'NULL')
      USING ERRCODE = '42501',
            DETAIL  = 'Awarded, completed, a reversed decline and a withdrawn acceptance are the agency''s (migration 122, rulings 4 and 8).';
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."project_assignments_write_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."project_assignments_write_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.project_documents_write_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_prefix text;
  v_lead   uuid;
BEGIN
  IF auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  -- Ruling 9 (a): nothing updates a document. With the self-row UPDATE policy dropped, row level
  -- security already refuses; this is defence in depth if a permissive policy is ever added back.
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'A document cannot be changed after upload.'
      USING ERRCODE = '42501',
            DETAIL  = 'project_documents rows are written once, by upload (migration 122, ruling 9).';
  END IF;

  -- Ruling 10 (a), every session: the file is the project's, and the row names it consistently.
  v_prefix := 'projects/' || NEW.project_id::text || '/';
  IF NEW.blob_path IS NULL OR lower(left(NEW.blob_path, length(v_prefix))) IS DISTINCT FROM v_prefix THEN
    RAISE EXCEPTION 'A document''s file must be stored under its own project.'
      USING ERRCODE = '42501',
            DETAIL  = 'project_documents.blob_path must start with projects/{project_id}/ (migration 122, ruling 10).';
  END IF;
  IF NEW.blob_url IS NULL OR right(NEW.blob_url, length(NEW.blob_path) + 1) IS DISTINCT FROM '/' || NEW.blob_path THEN
    RAISE EXCEPTION 'A document''s file address does not match its stored path.'
      USING ERRCODE = '42501',
            DETAIL  = 'project_documents.blob_url must end in ''/'' || blob_path (migration 122, ruling 10).';
  END IF;
  IF NEW.created_at IS DISTINCT FROM now() THEN
    RAISE EXCEPTION 'project_documents.created_at is set by the database.'
      USING ERRCODE = '42501',
            DETAIL  = 'created_at must be the default, now() (migration 122).';
  END IF;

  SELECT pr.org_id INTO v_lead FROM public.projects pr WHERE pr.id = NEW.project_id;
  IF coalesce(v_lead IN (SELECT public.current_user_org_ids()), false) THEN
    RETURN NEW;
  END IF;

  -- Ruling 13 (a): a vendor files a document on one of its own assignments on that project.
  IF NEW.assignment_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.project_assignments pa
                      JOIN public.partnerships p ON p.id = pa.partnership_id
                     WHERE pa.id = NEW.assignment_id
                       AND pa.project_id = NEW.project_id
                       AND p.vendor_org_id IN (SELECT public.current_user_org_ids())) THEN
    RAISE EXCEPTION 'A vendor can file a document only on its own assignment on that project.'
      USING ERRCODE = '42501',
            DETAIL  = 'project_documents.assignment_id must be one of the caller''s assignments on project_id (migration 122, ruling 13).';
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."project_documents_write_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."project_documents_write_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.project_leads_guard_membership()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_org_id uuid;
BEGIN
  -- THE EARLY RETURN THAT MAKES THE HANDOVER FREE. Stamping ended_at
  -- moves neither identity column, so the ordinary close leaves here
  -- having done two comparisons. A read-modify-write that sends the same
  -- values back is IS NOT DISTINCT FROM and leaves here too.
  IF TG_OP = 'UPDATE'
     AND NEW.user_id    IS NOT DISTINCT FROM OLD.user_id
     AND NEW.project_id IS NOT DISTINCT FROM OLD.project_id THEN
    RETURN NEW;
  END IF;

  -- A NULL point person is always allowed, and it has to be: this is
  -- exactly what the user_id foreign key's ON DELETE SET NULL does when
  -- an account is deleted, and refusing it would turn deleting a
  -- colleague into an error nobody could explain. 090 carries the same
  -- early return for the same reason.
  IF NEW.user_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT pr.org_id INTO v_org_id
  FROM public.projects pr
  WHERE pr.id = NEW.project_id;

  -- No such project. Say nothing here and let the foreign key raise
  -- 23503 a moment later, which is the accurate error. Answering with a
  -- membership refusal would send the reader looking at the wrong column.
  IF v_org_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- THE INVARIANT. Membership of the PERSON NAMED IN THE ROW, not of the
  -- caller. Nothing above or below reads auth.uid().
  IF NOT EXISTS (
    SELECT 1 FROM public.org_members m
    WHERE m.user_id = NEW.user_id
      AND m.org_id  = v_org_id
  ) THEN
    RAISE EXCEPTION 'That person is not on the team that owns this project.'
      USING ERRCODE = 'LG010';
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."project_leads_guard_membership"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."project_leads_guard_membership"() TO service_role;
CREATE OR REPLACE FUNCTION public.project_messages_write_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_lead uuid;
BEGIN
  IF auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'A sent message cannot be changed.'
      USING ERRCODE = '42501',
            DETAIL  = 'project_messages rows are written once (migration 122, ruling 9).';
  END IF;

  IF NEW.created_at IS DISTINCT FROM now() THEN
    RAISE EXCEPTION 'project_messages.created_at is set by the database.'
      USING ERRCODE = '42501',
            DETAIL  = 'created_at must be the default, now() (migration 122).';
  END IF;
  IF NEW.parent_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.project_messages m
                      WHERE m.id = NEW.parent_id AND m.project_id = NEW.project_id) THEN
    RAISE EXCEPTION 'A reply must answer a message on the same project.'
      USING ERRCODE = '42501',
            DETAIL  = 'project_messages.parent_id must name a message of the same project, visible to the caller (migration 122).';
  END IF;

  SELECT pr.org_id INTO v_lead FROM public.projects pr WHERE pr.id = NEW.project_id;
  IF coalesce(v_lead IN (SELECT public.current_user_org_ids()), false) THEN
    RETURN NEW;
  END IF;

  -- Ruling 13 (a). Today such an insert already fails on the route's read-back (the partner SELECT
  -- policy matches assignment_id only); now it fails loudly.
  IF NEW.assignment_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.project_assignments pa
                      JOIN public.partnerships p ON p.id = pa.partnership_id
                     WHERE pa.id = NEW.assignment_id
                       AND pa.project_id = NEW.project_id
                       AND p.vendor_org_id IN (SELECT public.current_user_org_ids())) THEN
    RAISE EXCEPTION 'A vendor can post a message only on its own assignment on that project.'
      USING ERRCODE = '42501',
            DETAIL  = 'project_messages.assignment_id must be one of the caller''s assignments on project_id (migration 122, ruling 13).';
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."project_messages_write_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."project_messages_write_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.rfp_magic_tokens_link_columns_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_changed   boolean;
  v_trusted   boolean;
  v_line_org  uuid;
  v_inbox_org uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_changed := NEW.rfp_line_id IS NOT NULL OR NEW.attached_inbox_id IS NOT NULL
              OR NEW.client_name_released IS NOT NULL;
  ELSE
    v_changed := NEW.rfp_line_id IS DISTINCT FROM OLD.rfp_line_id
              OR NEW.attached_inbox_id IS DISTINCT FROM OLD.attached_inbox_id
              OR NEW.client_name_released IS DISTINCT FROM OLD.client_name_released;
  END IF;

  v_trusted := auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated');

  -- (1) WHO MAY WRITE A LINK COLUMN.
  IF v_changed AND NOT v_trusted THEN
    IF NOT coalesce(NEW.org_id IN (SELECT public.current_user_org_ids()), false)
       OR (TG_OP = 'UPDATE' AND NOT coalesce(OLD.org_id IN (SELECT public.current_user_org_ids()), false)) THEN
      RAISE EXCEPTION 'That is not a field you can change.'
        USING ERRCODE = '42501',
              DETAIL  = 'rfp_magic_tokens.rfp_line_id, attached_inbox_id and client_name_released are written by the lead agency or the service role only (migration 118).';
    END IF;
  END IF;

  -- (2) THE LINE BELONGS TO THE TOKEN'S LEAD ORGANIZATION.
  IF NEW.rfp_line_id IS NOT NULL
     AND (TG_OP = 'INSERT'
          OR NEW.rfp_line_id IS DISTINCT FROM OLD.rfp_line_id
          OR NEW.org_id IS DISTINCT FROM OLD.org_id) THEN
    SELECT l.lead_org_id INTO v_line_org FROM public.rfp_record_lines l WHERE l.id = NEW.rfp_line_id;
    IF v_line_org IS DISTINCT FROM NEW.org_id THEN
      RAISE EXCEPTION 'That RFP line does not belong to this organization.'
        USING ERRCODE = '23514',
              DETAIL  = 'rfp_magic_tokens.rfp_line_id must reference an rfp_record_lines row with lead_org_id = org_id, visible to the caller (migration 118).';
    END IF;
  END IF;

  -- (3) THE ATTACHED INBOX ROW BELONGS TO THE TOKEN'S LEAD ORGANIZATION.
  IF NEW.attached_inbox_id IS NOT NULL
     AND (TG_OP = 'INSERT'
          OR NEW.attached_inbox_id IS DISTINCT FROM OLD.attached_inbox_id
          OR NEW.org_id IS DISTINCT FROM OLD.org_id) THEN
    SELECT i.lead_org_id INTO v_inbox_org FROM public.partner_rfp_inbox i WHERE i.id = NEW.attached_inbox_id;
    IF v_inbox_org IS DISTINCT FROM NEW.org_id THEN
      RAISE EXCEPTION 'That inbox row does not belong to this organization.'
        USING ERRCODE = '23514',
              DETAIL  = 'rfp_magic_tokens.attached_inbox_id must reference a partner_rfp_inbox row with lead_org_id = org_id, visible to the caller (migration 118).';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."rfp_magic_tokens_link_columns_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."rfp_magic_tokens_link_columns_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.rfp_magic_tokens_vendor_copy_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_bad text;
BEGIN
  IF NEW.reference_materials IS NULL OR jsonb_typeof(NEW.reference_materials) <> 'object' THEN
    -- NULL, or the legacy bare array of materials: nothing agency-only can hide in it by key.
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.reference_materials IS NOT DISTINCT FROM OLD.reference_materials THEN
    RETURN NEW;
  END IF;
  SELECT string_agg(k, ', ' ORDER BY k) INTO v_bad
    FROM jsonb_object_keys(NEW.reference_materials) k
   WHERE NOT (k = ANY (public.rfp_token_reference_materials_keys()));
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'A Lightning RFP invitation''s reference materials may not carry %.', v_bad
      USING ERRCODE = '23514',
            DETAIL  = 'rfp_magic_tokens.reference_materials may hold only public.rfp_token_reference_materials_keys() (migration 120). The output template lives on the RFP record (D9).';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."rfp_magic_tokens_vendor_copy_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."rfp_magic_tokens_vendor_copy_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.rfp_record_lines_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_lead  uuid;
  v_sent  timestamptz;
  v_found boolean := false;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.rfp_id IS DISTINCT FROM OLD.rfp_id THEN
    RAISE EXCEPTION 'A scope line cannot move to another RFP record.'
      USING ERRCODE = 'LG118',
            DETAIL  = 'rfp_record_lines.rfp_id is fixed after insert (migration 118).';
  END IF;

  SELECT r.lead_org_id, r.broadcast_at, true
    INTO v_lead, v_sent, v_found
    FROM public.rfp_records r
   WHERE r.id = NEW.rfp_id;

  IF v_found IS NOT TRUE THEN
    RAISE EXCEPTION 'That RFP record does not exist or is not yours.'
      USING ERRCODE = 'LG118',
            DETAIL  = 'rfp_record_lines.rfp_id must be an rfp_records row the caller can see (migration 118).';
  END IF;

  IF v_sent IS NOT NULL THEN
    RAISE EXCEPTION 'This RFP has been sent and is a snapshot. Its scope lines cannot change.'
      USING ERRCODE = 'LG118',
            DETAIL  = 'rfp_record_lines of a record with broadcast_at set are frozen (migration 118, ruling D5). Insert lines before setting broadcast_at.';
  END IF;

  -- The caller's value is ignored on every write. The parent decides.
  NEW.lead_org_id := v_lead;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."rfp_record_lines_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."rfp_record_lines_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.rfp_record_set_client_visibility(p_record uuid, p_show boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_found    boolean;
  v_snapshot text;
  v_released text;
  v_inbox    integer := 0;
  v_tokens   integer := 0;
BEGIN
  IF p_record IS NULL OR p_show IS NULL THEN
    RAISE EXCEPTION 'An RFP record and a true or false choice are both required.'
      USING ERRCODE = '22004';
  END IF;

  -- 1. The record, under the caller's RLS. Zero rows: refuse before anything is written.
  UPDATE public.rfp_records r
     SET show_client_to_vendors = p_show
   WHERE r.id = p_record
  RETURNING true, r.client_name_snapshot INTO v_found, v_snapshot;

  IF v_found IS NOT TRUE THEN
    RAISE EXCEPTION 'That RFP record does not exist or is not yours.'
      USING ERRCODE = 'P0002',
            DETAIL  = 'rfp_record_set_client_visibility matched no rfp_records row the caller may update (migration 119).';
  END IF;

  v_released := CASE WHEN p_show THEN nullif(btrim(v_snapshot), '') ELSE NULL END;

  -- 2. Every inbox row and token linked to this record's lines follows the record.
  UPDATE public.partner_rfp_inbox i
     SET client_name_released = v_released
   WHERE i.rfp_line_id IN (SELECT l.id FROM public.rfp_record_lines l WHERE l.rfp_id = p_record)
     AND i.client_name_released IS DISTINCT FROM v_released;
  GET DIAGNOSTICS v_inbox = ROW_COUNT;

  UPDATE public.rfp_magic_tokens t
     SET client_name_released = v_released
   WHERE t.rfp_line_id IN (SELECT l.id FROM public.rfp_record_lines l WHERE l.rfp_id = p_record)
     AND t.client_name_released IS DISTINCT FROM v_released;
  GET DIAGNOSTICS v_tokens = ROW_COUNT;

  RETURN jsonb_build_object('record', p_record, 'show_client_to_vendors', p_show,
                            'inbox_rows', v_inbox, 'tokens', v_tokens);
END;
$function$;
REVOKE ALL ON FUNCTION public."rfp_record_set_client_visibility"(p_record uuid, p_show boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."rfp_record_set_client_visibility"(p_record uuid, p_show boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public."rfp_record_set_client_visibility"(p_record uuid, p_show boolean) TO service_role;
CREATE OR REPLACE FUNCTION public.rfp_records_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  -- The D5 allow-list. Everything else is frozen once broadcast_at is set, including any column
  -- added to this table later.
  v_skip    text[] := ARRAY['show_client_to_vendors', 'response_deadline', 'close_bidding_at_deadline',
                            'archived_at', 'updated_at'];
  v_changed text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    RETURN NEW;
  END IF;

  IF NEW.lead_org_id IS DISTINCT FROM OLD.lead_org_id THEN
    RAISE EXCEPTION 'An RFP record cannot move to another organization.'
      USING ERRCODE = 'LG118',
            DETAIL  = 'rfp_records.lead_org_id is immutable after insert (migration 118).';
  END IF;

  IF OLD.broadcast_at IS NOT NULL THEN
    IF NEW.broadcast_at IS DISTINCT FROM OLD.broadcast_at THEN
      RAISE EXCEPTION 'This RFP has been sent. Its send time cannot be cleared or changed.'
        USING ERRCODE = 'LG118',
              DETAIL  = 'rfp_records.broadcast_at is fixed once set (migration 118, ruling D5).';
    END IF;

    -- D7: the foreign key's own ON DELETE SET NULL, and nothing that merely resembles it.
    IF OLD.project_id IS NOT NULL AND NEW.project_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.projects p WHERE p.id = OLD.project_id) THEN
      v_skip := array_append(v_skip, 'project_id');
    END IF;
    IF OLD.created_by IS NOT NULL AND NEW.created_by IS NULL
       AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = OLD.created_by) THEN
      v_skip := array_append(v_skip, 'created_by');
    END IF;

    SELECT string_agg(o.key, ', ' ORDER BY o.key)
      INTO v_changed
      FROM jsonb_each(to_jsonb(OLD) - v_skip) o
      LEFT JOIN jsonb_each(to_jsonb(NEW) - v_skip) n ON n.key = o.key
     WHERE n.value IS DISTINCT FROM o.value;

    IF v_changed IS NOT NULL THEN
      RAISE EXCEPTION 'This RFP has been sent and is a snapshot. Only the client toggle, the response deadline, closing at the deadline and archiving can change.'
        USING ERRCODE = 'LG118',
              DETAIL  = format('rfp_records columns frozen after broadcast_at (migration 118, ruling D5): %s', v_changed);
    END IF;
  END IF;

  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."rfp_records_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."rfp_records_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.rfp_token_reference_materials_keys()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT ARRAY['materials']::text[]
$function$;
REVOKE ALL ON FUNCTION public."rfp_token_reference_materials_keys"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."rfp_token_reference_materials_keys"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."rfp_token_reference_materials_keys"() TO service_role;
CREATE OR REPLACE FUNCTION public.rfp_vendor_copy_keys()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT ARRAY['projectName','overview','objectives','timeline','business_criteria_required','budget_categories','nda_link','response_deadline']::text[]
$function$;
REVOKE ALL ON FUNCTION public."rfp_vendor_copy_keys"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."rfp_vendor_copy_keys"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."rfp_vendor_copy_keys"() TO service_role;
CREATE OR REPLACE FUNCTION public.set_active_org(p_org_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'You must be signed in to switch organization.'
      USING ERRCODE = 'LG002';
  END IF;

  IF p_org_id IS NULL THEN
    RAISE EXCEPTION 'Choose an organization to act for.'
      USING ERRCODE = 'LG006';
  END IF;

  -- ONE ERROR FOR TWO CONDITIONS, ON PURPOSE, exactly as 089's LG001 is.
  -- "No such organization" and "not one of yours" are the same refusal
  -- with the same message and the same SQLSTATE. See the oracle
  -- assessment above; this is the line it is about.
  IF NOT EXISTS (
    SELECT 1 FROM public.org_members m
    WHERE m.user_id = v_uid
      AND m.org_id  = p_org_id
  ) THEN
    RAISE EXCEPTION 'That is not an organization you belong to.'
      USING ERRCODE = 'LG005';
  END IF;

  -- id = v_uid and nothing else. The row written is always the caller's
  -- own, and auth.uid() is the only thing that decides which row that is.
  UPDATE public.profiles
     SET active_org_id = p_org_id
   WHERE id = v_uid;

  -- Echoes back what the caller supplied. Deliberately nothing else -
  -- see the assessment above.
  RETURN jsonb_build_object('active_org_id', p_org_id);
END;
$function$;
REVOKE ALL ON FUNCTION public."set_active_org"(p_org_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."set_active_org"(p_org_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public."set_active_org"(p_org_id uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.set_active_role(p_role text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'You must be signed in to switch portal.' USING ERRCODE = 'LG002';
  END IF;

  IF p_role IS NULL OR p_role NOT IN ('agency', 'partner') THEN
    RAISE EXCEPTION 'Choose agency or partner.' USING ERRCODE = 'LG11C';
  END IF;

  -- VALIDATE BEFORE WRITING (090's order). Fixed messages; nothing about any organization is
  -- echoed, so neither refusal is an oracle.
  IF p_role = 'agency' AND NOT EXISTS (
       SELECT 1 FROM public.org_members m JOIN public.organizations o ON o.id = m.org_id
        WHERE m.user_id = v_uid AND o.is_lead_agency AND o.is_paid) THEN
    RAISE EXCEPTION 'Agency access requires a paid lead-agency account.' USING ERRCODE = 'LG11A';
  END IF;

  IF p_role = 'partner' AND NOT EXISTS (
       SELECT 1 FROM public.org_members m JOIN public.organizations o ON o.id = m.org_id
        WHERE m.user_id = v_uid AND o.is_vendor) THEN
    RAISE EXCEPTION 'Vendor mode is available to members of a vendor company.' USING ERRCODE = 'LG11B';
  END IF;

  -- THE DELIBERATE EXEMPTION (see the header): transaction-local, scoped to this one UPDATE.
  PERFORM set_config('ligament.set_active_role', v_uid::text, true);
  UPDATE public.profiles SET active_role = p_role WHERE id = v_uid;
  PERFORM set_config('ligament.set_active_role', '', true);

  RETURN jsonb_build_object('active_role', p_role);
END;
$function$;
REVOKE ALL ON FUNCTION public."set_active_role"(p_role text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."set_active_role"(p_role text) TO authenticated;
GRANT EXECUTE ON FUNCTION public."set_active_role"(p_role text) TO service_role;
CREATE OR REPLACE FUNCTION public.set_project_lead(p_project_id uuid, p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid      uuid        := auth.uid();
  v_now      timestamptz := now();
  v_org_id   uuid;
  v_open_id  uuid;
  v_previous uuid;
  v_new_id   uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'You must be signed in to set a point person.'
      USING ERRCODE = 'LG002';
  END IF;

  IF p_project_id IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION 'Choose a project and a point person.'
      USING ERRCODE = 'LG006';
  END IF;

  -- AUTHORIZATION. One refusal for two conditions - "no such project" and
  -- "not a project of yours" are the same LG011 with the same message,
  -- because distinguishing them would confirm that another organization's
  -- project exists. 089's LG001 and 090's LG005 set this precedent.
  SELECT pr.org_id INTO v_org_id
  FROM public.projects pr
  WHERE pr.id = p_project_id
    AND pr.org_id IN (
      SELECT m.org_id FROM public.org_members m WHERE m.user_id = v_uid
    );

  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'That is not a project you can change.'
      USING ERRCODE = 'LG011';
  END IF;

  -- The incoming point person must be on the same team. The trigger
  -- enforces this too and would catch it at the INSERT below; checking
  -- here as well is what makes the refusal arrive before anything is
  -- written, so a rejected handover never closes the standing lead.
  IF NOT EXISTS (
    SELECT 1 FROM public.org_members m
    WHERE m.user_id = p_user_id
      AND m.org_id  = v_org_id
  ) THEN
    RAISE EXCEPTION 'That person is not on the team that owns this project.'
      USING ERRCODE = 'LG010';
  END IF;

  -- LOCK THE OPEN LEAD ROW. Two team members reassigning the same project
  -- at the same moment serialize here. If there is NO open lead, this
  -- locks nothing and the two INSERTs race - the loser gets 23505 from the
  -- partial unique index, which is a loud, correct failure rather than a
  -- second open lead.
  --
  -- 098: `AND l.role = 'lead'` IS THE FIX. Without it this predicate
  -- matches every open row - the lead AND every contributor - and
  -- `SELECT ... INTO` silently takes an arbitrary one of them. See PART A,
  -- THE DEFECT at the head of this file for the three outcomes.
  SELECT l.id, l.user_id INTO v_open_id, v_previous
  FROM public.project_leads l
  WHERE l.project_id = p_project_id
    AND l.ended_at IS NULL
    AND l.role = 'lead'                                          -- 098: THE FIX
  FOR UPDATE;

  -- ALREADY THE POINT PERSON. Setting Dana to Dana is not a handover and
  -- must not write a closed row saying she handed over to herself.
  IF v_open_id IS NOT NULL AND v_previous IS NOT DISTINCT FROM p_user_id THEN
    RETURN jsonb_build_object(
      'project_id',       p_project_id,
      'user_id',          p_user_id,
      'previous_user_id', v_previous,
      'lead_id',          v_open_id,
      'changed',          false
    );
  END IF;

  -- THE HANDOVER, BOTH HALVES, ONE TRANSACTION. The same v_now closes the
  -- old row and opens the new one, so the history has no gap and no
  -- overlap. This closes an open row whose user_id is NULL too - the
  -- residue of a deleted account - which is how that state gets cleared.
  IF v_open_id IS NOT NULL THEN
    UPDATE public.project_leads
       SET ended_at = v_now
     WHERE id = v_open_id
       AND role = 'lead';                                        -- 098: belt and braces
  END IF;

  INSERT INTO public.project_leads (project_id, user_id, started_at, role)
  VALUES (p_project_id, p_user_id, v_now, 'lead')                -- 098: explicit, not defaulted
  RETURNING id INTO v_new_id;

  RETURN jsonb_build_object(
    'project_id',       p_project_id,
    'user_id',          p_user_id,
    'previous_user_id', v_previous,
    'lead_id',          v_new_id,
    'changed',          true
  );
END;
$function$;
REVOKE ALL ON FUNCTION public."set_project_lead"(p_project_id uuid, p_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."set_project_lead"(p_project_id uuid, p_user_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public."set_project_lead"(p_project_id uuid, p_user_id uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.source_documents_feeder_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_org    uuid;
  v_prefix text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- The file a row names never changes: no update can point a row at another file, or another tenant's.
    IF NEW.kind IS DISTINCT FROM OLD.kind OR NEW.blob_path IS DISTINCT FROM OLD.blob_path THEN
      RAISE EXCEPTION 'source_documents.kind and blob_path are immutable once recorded'
        USING ERRCODE = '23514', DETAIL = 'Migration 123, rulings 7 and 8.';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.kind = 'manual' THEN
    IF NEW.blob_path IS NOT NULL THEN
      RAISE EXCEPTION 'a manual source document has no file, so no blob_path'
        USING ERRCODE = '23514', DETAIL = 'Migration 123, ruling 7.';
    END IF;
    RETURN NEW;
  END IF;

  -- Ruling 8: a new file lives under budget/<the project's org>/<project>/<this document>/<sha256>.<ext>.
  SELECT pr.org_id INTO v_org FROM public.projects pr WHERE pr.id = NEW.project_id;
  v_prefix := 'budget/' || coalesce(v_org::text, '?') || '/' || NEW.project_id::text || '/' || NEW.id::text || '/';
  IF v_org IS NULL OR NEW.blob_path IS NULL
     OR left(NEW.blob_path, length(v_prefix)) <> v_prefix
     OR substr(NEW.blob_path, length(v_prefix) + 1) !~ '^[0-9a-f]{64}\.(pdf|jpg|png|webp|gif)$' THEN
    RAISE EXCEPTION 'a new budget file must be stored under budget/<organization>/<project>/<document>/<sha256>.<ext> for its own project'
      USING ERRCODE = '23514', DETAIL = 'Migration 123, ruling 8. Rows from before 123 keep their path.';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."source_documents_feeder_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."source_documents_feeder_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.source_documents_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_lead_org uuid;
  v_project_org uuid;
  v_status text;
BEGIN
  IF NEW.partnership_id IS NOT NULL THEN
    SELECT ps.lead_org_id, ps.status INTO v_lead_org, v_status FROM public.partnerships ps WHERE ps.id = NEW.partnership_id;
    SELECT pr.org_id INTO v_project_org FROM public.projects pr WHERE pr.id = NEW.project_id;
    IF v_lead_org IS NULL OR v_project_org IS NULL OR v_lead_org <> v_project_org THEN
      RAISE EXCEPTION 'source_documents: partnership % does not belong to the organization that owns project %',
        NEW.partnership_id, NEW.project_id
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' AND NEW.uploader_side = 'vendor'
     AND v_status IS DISTINCT FROM 'active' AND v_status IS DISTINCT FROM 'suspended' THEN
    RAISE EXCEPTION 'source_documents: a vendor document can only be filed while partnership % is active or suspended (it is %)',
      NEW.partnership_id, coalesce(v_status, 'unknown')
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.project_id IS DISTINCT FROM OLD.project_id
       OR NEW.uploader_side IS DISTINCT FROM OLD.uploader_side THEN
      RAISE EXCEPTION 'source_documents.project_id and uploader_side are immutable (the vendor''s right to a document it provided cannot be revoked by an update)'
        USING ERRCODE = '23514';
    END IF;
    IF OLD.partnership_id IS NOT NULL AND NEW.partnership_id IS DISTINCT FROM OLD.partnership_id THEN
      RAISE EXCEPTION 'source_documents.partnership_id cannot be changed once set'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."source_documents_guard"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."source_documents_guard"() TO service_role;
CREATE OR REPLACE FUNCTION public.vendor_awarded_projects(p_project_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object(
           'id',          pr.id,
           'org_id',      pr.org_id,
           'name',        pr.name,
           'client_name', pr.client_name,
           'status',      pr.status,
           'start_date',  pr.start_date,
           'end_date',    pr.end_date,
           'updated_at',  pr.updated_at)
  FROM public.projects pr
  WHERE auth.uid() IS NOT NULL
    AND (p_project_ids IS NULL OR pr.id = ANY (p_project_ids))
    AND EXISTS (
      SELECT 1
      FROM public.project_assignments pa
      JOIN public.partnerships ps ON ps.id = pa.partnership_id
      WHERE pa.project_id = pr.id
        AND (pa.status = 'awarded' OR (pa.status = 'completed' AND pa.awarded_at IS NOT NULL))
        -- The award must come from the organization that owns the project.
        AND ps.lead_org_id = pr.org_id
        AND ps.vendor_org_id IN (SELECT public.current_user_org_ids()))
  ORDER BY pr.updated_at DESC NULLS LAST, pr.id;
$function$;
REVOKE ALL ON FUNCTION public."vendor_awarded_projects"(p_project_ids uuid[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."vendor_awarded_projects"(p_project_ids uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public."vendor_awarded_projects"(p_project_ids uuid[]) TO service_role;
CREATE OR REPLACE FUNCTION public.vendor_emittable_event_types()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT ARRAY[
    'bid.submit',
    'bid.revise',
    'rfp.view',
    'invitation.accept',
    'invitation.decline',
    'nda.acknowledge',
    'status_update.post'
  ]::text[];
$function$;
REVOKE ALL ON FUNCTION public."vendor_emittable_event_types"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."vendor_emittable_event_types"() TO anon;
GRANT EXECUTE ON FUNCTION public."vendor_emittable_event_types"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."vendor_emittable_event_types"() TO service_role;
CREATE OR REPLACE FUNCTION public.vendor_expertise_merge(p_source uuid, p_target uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_source_org uuid;
  v_target_org uuid;
  v_added      integer;
  v_deleted    integer;
BEGIN
  IF p_source IS NULL OR p_target IS NULL OR p_source = p_target THEN
    RAISE EXCEPTION 'Choose two different expertise tags to merge.' USING ERRCODE = '22023';
  END IF;

  SELECT t.lead_org_id INTO v_source_org FROM public.vendor_expertise_tags t WHERE t.id = p_source;
  SELECT t.lead_org_id INTO v_target_org FROM public.vendor_expertise_tags t WHERE t.id = p_target;
  IF v_source_org IS NULL OR v_target_org IS NULL OR v_source_org <> v_target_org THEN
    RAISE EXCEPTION 'That expertise tag could not be found.' USING ERRCODE = 'P0002';
  END IF;

  IF NOT coalesce(v_source_org IN (SELECT public.current_user_admin_org_ids()), false) THEN
    RAISE EXCEPTION 'Only an organization admin can merge expertise tags.'
      USING ERRCODE = '42501',
            DETAIL  = 'Any member can add a tag; renaming and merging are limited to owners and admins (migration 125, R3).';
  END IF;

  -- Every vendor carrying the source keeps the meaning: it gets the target.
  INSERT INTO public.vendor_expertise_assignments (partnership_id, tag_id, lead_org_id)
  SELECT a.partnership_id, p_target, a.lead_org_id
    FROM public.vendor_expertise_assignments a
   WHERE a.tag_id = p_source
  ON CONFLICT (partnership_id, tag_id) DO NOTHING;
  GET DIAGNOSTICS v_added = ROW_COUNT;

  DELETE FROM public.vendor_expertise_assignments a WHERE a.tag_id = p_source;

  DELETE FROM public.vendor_expertise_tags t WHERE t.id = p_source;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  IF v_deleted <> 1 THEN
    RAISE EXCEPTION 'The merge did not complete: the source tag could not be removed.' USING ERRCODE = '42501';
  END IF;

  RETURN v_added;
END;
$function$;
REVOKE ALL ON FUNCTION public."vendor_expertise_merge"(p_source uuid, p_target uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."vendor_expertise_merge"(p_source uuid, p_target uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public."vendor_expertise_merge"(p_source uuid, p_target uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.vendor_visible_event_types()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT ARRAY[
    -- Vendor pool
    'vendor.invite',
    'vendor.invite_resend',
    -- RFP
    'rfp.broadcast',
    'rfp.magic_link_send',
    'rfp.deadline_set',
    'rfp.deadline_change',
    -- Bids, agency side
    'bid.shortlist',
    'bid.meeting_request',
    'bid.award',
    'bid.decline',
    'bid.feedback',
    -- Onboarding and delivery
    'onboarding.package_send',
    'onboarding.deploy',
    'msa.confirm',
    'status_update.resolve',
    -- Money
    'payment.mark_paid',
    -- Vendor side, where the lead agency is the counterparty
    'bid.submit',
    'bid.revise',
    'rfp.view',
    'invitation.accept',
    'invitation.decline',
    'nda.acknowledge',
    'status_update.post'
  ]::text[];
$function$;
REVOKE ALL ON FUNCTION public."vendor_visible_event_types"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."vendor_visible_event_types"() TO anon;
GRANT EXECUTE ON FUNCTION public."vendor_visible_event_types"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."vendor_visible_event_types"() TO service_role;
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION handle_new_user();
CREATE TRIGGER assignment_agreements_write_guard BEFORE INSERT OR UPDATE ON public.assignment_agreements FOR EACH ROW EXECUTE FUNCTION assignment_agreements_write_guard();
CREATE TRIGGER budget_category_merges_guard BEFORE INSERT ON public.budget_category_merges FOR EACH ROW EXECUTE FUNCTION budget_category_merges_guard();
CREATE TRIGGER budget_document_ingests_guard BEFORE INSERT OR UPDATE ON public.budget_document_ingests FOR EACH ROW EXECUTE FUNCTION budget_document_ingests_guard();
CREATE TRIGGER budget_lines_compute_estimate BEFORE INSERT OR UPDATE ON public.budget_lines FOR EACH ROW EXECUTE FUNCTION budget_lines_compute_estimate();
CREATE TRIGGER delivery_review_private_guard BEFORE INSERT OR UPDATE ON public.delivery_review_private FOR EACH ROW EXECUTE FUNCTION delivery_review_private_guard();
CREATE TRIGGER delivery_reviews_private_columns_guard BEFORE INSERT OR UPDATE ON public.delivery_reviews FOR EACH ROW EXECUTE FUNCTION delivery_reviews_private_columns_guard();
CREATE TRIGGER invitation_requests_write_guard BEFORE INSERT OR UPDATE ON public.invitation_requests FOR EACH ROW EXECUTE FUNCTION invitation_requests_write_guard();
CREATE TRIGGER ledger_entries_feeder_guard BEFORE INSERT OR UPDATE ON public.ledger_entries FOR EACH ROW EXECUTE FUNCTION ledger_entries_feeder_guard();
CREATE TRIGGER ledger_entries_guard BEFORE INSERT OR UPDATE ON public.ledger_entries FOR EACH ROW EXECUTE FUNCTION ledger_entries_guard();
CREATE TRIGGER milestone_events_write_guard BEFORE INSERT ON public.milestone_events FOR EACH ROW EXECUTE FUNCTION milestone_events_write_guard();
CREATE TRIGGER onboarding_packages_write_guard BEFORE INSERT OR UPDATE ON public.onboarding_packages FOR EACH ROW EXECUTE FUNCTION onboarding_packages_write_guard();
CREATE TRIGGER organizations_columns_guard BEFORE UPDATE ON public.organizations FOR EACH ROW EXECUTE FUNCTION organizations_guard_columns();
CREATE TRIGGER partner_access_requests_write_guard BEFORE INSERT OR UPDATE ON public.partner_access_requests FOR EACH ROW EXECUTE FUNCTION partner_access_requests_write_guard();
CREATE TRIGGER partner_rfp_inbox_link_columns_guard BEFORE INSERT OR UPDATE ON public.partner_rfp_inbox FOR EACH ROW EXECUTE FUNCTION partner_rfp_inbox_link_columns_guard();
CREATE TRIGGER partner_rfp_inbox_vendor_copy_guard BEFORE INSERT OR UPDATE ON public.partner_rfp_inbox FOR EACH ROW EXECUTE FUNCTION partner_rfp_inbox_vendor_copy_guard();
CREATE TRIGGER partner_rfp_response_private_guard BEFORE INSERT OR UPDATE ON public.partner_rfp_response_private FOR EACH ROW EXECUTE FUNCTION partner_rfp_response_private_guard();
CREATE TRIGGER partner_rfp_response_versions_write_guard BEFORE INSERT OR UPDATE ON public.partner_rfp_response_versions FOR EACH ROW EXECUTE FUNCTION partner_rfp_response_versions_write_guard();
CREATE TRIGGER partner_rfp_responses_private_columns_guard BEFORE INSERT OR UPDATE ON public.partner_rfp_responses FOR EACH ROW EXECUTE FUNCTION partner_rfp_responses_private_columns_guard();
CREATE TRIGGER partner_rfp_responses_vendor_write_guard BEFORE INSERT OR UPDATE ON public.partner_rfp_responses FOR EACH ROW EXECUTE FUNCTION partner_rfp_responses_vendor_write_guard();
CREATE TRIGGER partner_status_updates_write_guard BEFORE INSERT OR UPDATE ON public.partner_status_updates FOR EACH ROW EXECUTE FUNCTION partner_status_updates_write_guard();
CREATE TRIGGER partnership_owners_membership_guard BEFORE INSERT OR UPDATE ON public.partnership_owners FOR EACH ROW EXECUTE FUNCTION partnership_owners_guard_membership();
CREATE TRIGGER partnership_private_notes_guard BEFORE INSERT OR UPDATE ON public.partnership_private_notes FOR EACH ROW EXECUTE FUNCTION partnership_private_notes_guard();
CREATE TRIGGER partnership_private_reliability_guard BEFORE INSERT OR UPDATE ON public.partnership_private_reliability FOR EACH ROW EXECUTE FUNCTION partnership_private_reliability_guard();
CREATE TRIGGER partnerships_guard_identity_columns BEFORE UPDATE ON public.partnerships FOR EACH ROW EXECUTE FUNCTION partnerships_guard_identity_columns();
CREATE TRIGGER partnerships_guard_status_transition BEFORE UPDATE ON public.partnerships FOR EACH ROW EXECUTE FUNCTION partnerships_guard_status_transition();
CREATE TRIGGER partnerships_reliability_columns_guard BEFORE INSERT OR UPDATE ON public.partnerships FOR EACH ROW EXECUTE FUNCTION partnerships_reliability_columns_guard();
CREATE TRIGGER profiles_active_org_guard BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION profiles_guard_active_org();
CREATE TRIGGER profiles_authority_columns_guard BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION profiles_guard_authority_columns();
CREATE TRIGGER profiles_role_columns_guard BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION profiles_guard_role_columns();
CREATE TRIGGER project_assignments_write_guard BEFORE INSERT OR UPDATE ON public.project_assignments FOR EACH ROW EXECUTE FUNCTION project_assignments_write_guard();
CREATE TRIGGER project_documents_write_guard BEFORE INSERT OR UPDATE ON public.project_documents FOR EACH ROW EXECUTE FUNCTION project_documents_write_guard();
CREATE TRIGGER project_leads_membership_guard BEFORE INSERT OR UPDATE ON public.project_leads FOR EACH ROW EXECUTE FUNCTION project_leads_guard_membership();
CREATE TRIGGER project_messages_write_guard BEFORE INSERT OR UPDATE ON public.project_messages FOR EACH ROW EXECUTE FUNCTION project_messages_write_guard();
CREATE TRIGGER rfp_magic_tokens_link_columns_guard BEFORE INSERT OR UPDATE ON public.rfp_magic_tokens FOR EACH ROW EXECUTE FUNCTION rfp_magic_tokens_link_columns_guard();
CREATE TRIGGER rfp_magic_tokens_vendor_copy_guard BEFORE INSERT OR UPDATE ON public.rfp_magic_tokens FOR EACH ROW EXECUTE FUNCTION rfp_magic_tokens_vendor_copy_guard();
CREATE TRIGGER rfp_record_lines_guard BEFORE INSERT OR UPDATE ON public.rfp_record_lines FOR EACH ROW EXECUTE FUNCTION rfp_record_lines_guard();
CREATE TRIGGER rfp_records_guard BEFORE INSERT OR UPDATE ON public.rfp_records FOR EACH ROW EXECUTE FUNCTION rfp_records_guard();
CREATE TRIGGER source_documents_feeder_guard BEFORE INSERT OR UPDATE ON public.source_documents FOR EACH ROW EXECUTE FUNCTION source_documents_feeder_guard();
CREATE TRIGGER source_documents_guard BEFORE INSERT OR UPDATE ON public.source_documents FOR EACH ROW EXECUTE FUNCTION source_documents_guard();
ALTER TABLE public."agency_library_documents" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."agency_library_documents" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."agency_library_documents" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."agency_library_documents" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."agency_library_documents" TO service_role;
ALTER TABLE public."agency_partner_invitations" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."agency_partner_invitations" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."agency_partner_invitations" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."agency_partner_invitations" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."agency_partner_invitations" TO service_role;
ALTER TABLE public."assignment_agreements" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."assignment_agreements" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."assignment_agreements" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."assignment_agreements" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."assignment_agreements" TO service_role;
ALTER TABLE public."bid_comparisons" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."bid_comparisons" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."bid_comparisons" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."bid_comparisons" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."bid_comparisons" TO service_role;
ALTER TABLE public."bid_decompositions" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."bid_decompositions" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."bid_decompositions" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."bid_decompositions" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."bid_decompositions" TO service_role;
ALTER TABLE public."bid_evaluation_scores" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."bid_evaluation_scores" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."bid_evaluation_scores" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."bid_evaluation_scores" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."bid_evaluation_scores" TO service_role;
ALTER TABLE public."bid_evaluations" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."bid_evaluations" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."bid_evaluations" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."bid_evaluations" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."bid_evaluations" TO service_role;
ALTER TABLE public."bid_scoring_criteria" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."bid_scoring_criteria" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."bid_scoring_criteria" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."bid_scoring_criteria" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."bid_scoring_criteria" TO service_role;
ALTER TABLE public."bid_scoring_templates" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."bid_scoring_templates" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."bid_scoring_templates" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."bid_scoring_templates" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."bid_scoring_templates" TO service_role;
ALTER TABLE public."brief_interpretations" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."brief_interpretations" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."brief_interpretations" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."brief_interpretations" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."brief_interpretations" TO service_role;
ALTER TABLE public."budget_category_merges" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."budget_category_merges" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."budget_category_merges" TO service_role;
GRANT INSERT, SELECT ON public."budget_category_merges" TO authenticated;
ALTER TABLE public."budget_document_ingests" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."budget_document_ingests" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."budget_document_ingests" TO service_role;
GRANT INSERT, SELECT, UPDATE ON public."budget_document_ingests" TO authenticated;
ALTER TABLE public."budget_lines" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."budget_lines" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."budget_lines" TO service_role;
GRANT INSERT, SELECT, UPDATE, DELETE ON public."budget_lines" TO authenticated;
ALTER TABLE public."budget_project_categories" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."budget_project_categories" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."budget_project_categories" TO service_role;
GRANT INSERT, SELECT, UPDATE, DELETE ON public."budget_project_categories" TO authenticated;
ALTER TABLE public."budget_template_categories" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."budget_template_categories" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."budget_template_categories" TO service_role;
GRANT INSERT, SELECT, UPDATE, DELETE ON public."budget_template_categories" TO authenticated;
ALTER TABLE public."client_cash_flow" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."client_cash_flow" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."client_cash_flow" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."client_cash_flow" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."client_cash_flow" TO service_role;
ALTER TABLE public."clients" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."clients" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."clients" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."clients" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."clients" TO service_role;
ALTER TABLE public."contact_submissions" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."contact_submissions" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."contact_submissions" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."contact_submissions" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."contact_submissions" TO service_role;
ALTER TABLE public."delivery_review_private" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."delivery_review_private" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."delivery_review_private" TO service_role;
GRANT INSERT, SELECT, UPDATE ON public."delivery_review_private" TO authenticated;
ALTER TABLE public."delivery_review_scores" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."delivery_review_scores" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."delivery_review_scores" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."delivery_review_scores" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."delivery_review_scores" TO service_role;
ALTER TABLE public."delivery_reviews" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."delivery_reviews" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."delivery_reviews" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."delivery_reviews" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."delivery_reviews" TO service_role;
ALTER TABLE public."email_connections" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."email_connections" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."email_connections" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."email_connections" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."email_connections" TO service_role;
ALTER TABLE public."invitation_requests" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."invitation_requests" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."invitation_requests" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."invitation_requests" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."invitation_requests" TO service_role;
ALTER TABLE public."ledger_entries" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."ledger_entries" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."ledger_entries" TO service_role;
GRANT INSERT, SELECT, UPDATE ON public."ledger_entries" TO authenticated;
ALTER TABLE public."milestone_events" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."milestone_events" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."milestone_events" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."milestone_events" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."milestone_events" TO service_role;
ALTER TABLE public."msa_agreements" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."msa_agreements" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."msa_agreements" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."msa_agreements" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."msa_agreements" TO service_role;
ALTER TABLE public."notifications" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."notifications" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."notifications" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."notifications" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."notifications" TO service_role;
ALTER TABLE public."onboarding_deployments" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."onboarding_deployments" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."onboarding_deployments" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."onboarding_deployments" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."onboarding_deployments" TO service_role;
ALTER TABLE public."onboarding_package_documents" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."onboarding_package_documents" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."onboarding_package_documents" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."onboarding_package_documents" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."onboarding_package_documents" TO service_role;
ALTER TABLE public."onboarding_packages" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."onboarding_packages" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."onboarding_packages" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."onboarding_packages" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."onboarding_packages" TO service_role;
ALTER TABLE public."org_invitations" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."org_invitations" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."org_invitations" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."org_invitations" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."org_invitations" TO service_role;
ALTER TABLE public."org_members" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."org_members" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."org_members" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."org_members" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."org_members" TO service_role;
ALTER TABLE public."organizations" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."organizations" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."organizations" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."organizations" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."organizations" TO service_role;
ALTER TABLE public."partner_access_requests" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."partner_access_requests" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."partner_access_requests" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."partner_access_requests" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."partner_access_requests" TO service_role;
ALTER TABLE public."partner_rfp_inbox" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."partner_rfp_inbox" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."partner_rfp_inbox" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."partner_rfp_inbox" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."partner_rfp_inbox" TO service_role;
ALTER TABLE public."partner_rfp_response_private" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."partner_rfp_response_private" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."partner_rfp_response_private" TO service_role;
GRANT INSERT, SELECT, UPDATE ON public."partner_rfp_response_private" TO authenticated;
ALTER TABLE public."partner_rfp_response_versions" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."partner_rfp_response_versions" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."partner_rfp_response_versions" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."partner_rfp_response_versions" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."partner_rfp_response_versions" TO service_role;
ALTER TABLE public."partner_rfp_responses" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."partner_rfp_responses" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."partner_rfp_responses" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."partner_rfp_responses" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."partner_rfp_responses" TO service_role;
ALTER TABLE public."partner_status_updates" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."partner_status_updates" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."partner_status_updates" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."partner_status_updates" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."partner_status_updates" TO service_role;
ALTER TABLE public."partner_vouches" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."partner_vouches" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."partner_vouches" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."partner_vouches" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."partner_vouches" TO service_role;
ALTER TABLE public."partnership_owners" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."partnership_owners" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."partnership_owners" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."partnership_owners" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."partnership_owners" TO service_role;
ALTER TABLE public."partnership_private_notes" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."partnership_private_notes" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."partnership_private_notes" TO service_role;
GRANT INSERT, SELECT, UPDATE ON public."partnership_private_notes" TO authenticated;
ALTER TABLE public."partnership_private_reliability" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."partnership_private_reliability" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."partnership_private_reliability" TO service_role;
GRANT INSERT, SELECT, UPDATE ON public."partnership_private_reliability" TO authenticated;
ALTER TABLE public."partnership_profile_context" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."partnership_profile_context" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."partnership_profile_context" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."partnership_profile_context" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."partnership_profile_context" TO service_role;
ALTER TABLE public."partnerships" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."partnerships" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."partnerships" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."partnerships" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."partnerships" TO service_role;
ALTER TABLE public."payment_milestones" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."payment_milestones" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."payment_milestones" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."payment_milestones" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."payment_milestones" TO service_role;
ALTER TABLE public."profiles" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."profiles" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."profiles" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."profiles" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."profiles" TO service_role;
ALTER TABLE public."project_assignments" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."project_assignments" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."project_assignments" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."project_assignments" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."project_assignments" TO service_role;
ALTER TABLE public."project_documents" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."project_documents" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."project_documents" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."project_documents" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."project_documents" TO service_role;
ALTER TABLE public."project_leads" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."project_leads" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."project_leads" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."project_leads" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."project_leads" TO service_role;
ALTER TABLE public."project_messages" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."project_messages" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."project_messages" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."project_messages" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."project_messages" TO service_role;
ALTER TABLE public."projects" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."projects" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."projects" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."projects" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."projects" TO service_role;
ALTER TABLE public."rfp_magic_tokens" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."rfp_magic_tokens" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."rfp_magic_tokens" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."rfp_magic_tokens" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."rfp_magic_tokens" TO service_role;
ALTER TABLE public."rfp_record_lines" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."rfp_record_lines" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."rfp_record_lines" TO service_role;
GRANT INSERT, SELECT, UPDATE ON public."rfp_record_lines" TO authenticated;
ALTER TABLE public."rfp_records" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."rfp_records" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."rfp_records" TO service_role;
GRANT INSERT, SELECT, UPDATE ON public."rfp_records" TO authenticated;
ALTER TABLE public."source_documents" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."source_documents" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."source_documents" TO service_role;
GRANT INSERT, SELECT, UPDATE ON public."source_documents" TO authenticated;
ALTER TABLE public."usage_tracking" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."usage_tracking" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."usage_tracking" TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, MAINTAIN ON public."usage_tracking" TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."usage_tracking" TO service_role;
ALTER TABLE public."vendor_expertise_assignments" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."vendor_expertise_assignments" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."vendor_expertise_assignments" TO service_role;
GRANT SELECT, DELETE ON public."vendor_expertise_assignments" TO authenticated;
ALTER TABLE public."vendor_expertise_tags" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."vendor_expertise_tags" FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public."vendor_expertise_tags" TO service_role;
GRANT SELECT, DELETE ON public."vendor_expertise_tags" TO authenticated;
GRANT INSERT ("partnership_id") ON public."vendor_expertise_assignments" TO authenticated;
GRANT INSERT ("tag_id") ON public."vendor_expertise_assignments" TO authenticated;
GRANT INSERT ("lead_org_id") ON public."vendor_expertise_assignments" TO authenticated;
GRANT INSERT ("lead_org_id") ON public."vendor_expertise_tags" TO authenticated;
GRANT INSERT ("label"), UPDATE ("label") ON public."vendor_expertise_tags" TO authenticated;
CREATE POLICY "Agency manages own library documents" ON public."agency_library_documents" AS PERMISSIVE FOR ALL TO authenticated USING ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Agencies can create invitations" ON public."agency_partner_invitations" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Agencies can update their invitations" ON public."agency_partner_invitations" AS PERMISSIVE FOR UPDATE TO authenticated USING ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Agencies can view their sent invitations" ON public."agency_partner_invitations" AS PERMISSIVE FOR SELECT TO authenticated USING ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Agencies manage agreements for their project assignments" ON public."assignment_agreements" AS PERMISSIVE FOR ALL TO authenticated USING ((assignment_id IN ( SELECT pa.id
   FROM (project_assignments pa
     JOIN projects pr ON ((pa.project_id = pr.id)))
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))))) WITH CHECK ((assignment_id IN ( SELECT pa.id
   FROM (project_assignments pa
     JOIN projects pr ON ((pa.project_id = pr.id)))
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "Partners read and update own assignment agreements" ON public."assignment_agreements" AS PERMISSIVE FOR SELECT TO authenticated USING ((assignment_id IN ( SELECT pa.id
   FROM (project_assignments pa
     JOIN partnerships p ON ((pa.partnership_id = p.id)))
  WHERE (p.vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "Partners update agreement signature fields" ON public."assignment_agreements" AS PERMISSIVE FOR UPDATE TO authenticated USING ((assignment_id IN ( SELECT pa.id
   FROM (project_assignments pa
     JOIN partnerships p ON ((pa.partnership_id = p.id)))
  WHERE (p.vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))))) WITH CHECK ((assignment_id IN ( SELECT pa.id
   FROM (project_assignments pa
     JOIN partnerships p ON ((pa.partnership_id = p.id)))
  WHERE (p.vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "Agencies manage own bid comparisons" ON public."bid_comparisons" AS PERMISSIVE FOR ALL TO authenticated USING ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Agencies manage own bid decompositions" ON public."bid_decompositions" AS PERMISSIVE FOR ALL TO authenticated USING ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Agencies manage own bid evaluation scores" ON public."bid_evaluation_scores" AS PERMISSIVE FOR ALL TO authenticated USING ((EXISTS ( SELECT 1
   FROM bid_evaluations e
  WHERE ((e.id = bid_evaluation_scores.evaluation_id) AND (e.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM bid_evaluations e
  WHERE ((e.id = bid_evaluation_scores.evaluation_id) AND (e.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))))));
CREATE POLICY "Agencies manage own bid evaluations" ON public."bid_evaluations" AS PERMISSIVE FOR ALL TO authenticated USING ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Agencies manage own scoring criteria" ON public."bid_scoring_criteria" AS PERMISSIVE FOR ALL TO authenticated USING ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Agencies manage own scoring templates" ON public."bid_scoring_templates" AS PERMISSIVE FOR ALL TO authenticated USING ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Users can manage their own interpretations" ON public."brief_interpretations" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));
CREATE POLICY "budget_category_merges_org_insert" ON public."budget_category_merges" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "budget_category_merges_org_select" ON public."budget_category_merges" AS PERMISSIVE FOR SELECT TO authenticated USING ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "budget_document_ingests_agency_insert" ON public."budget_document_ingests" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_entitled_lead_org_ids() AS current_user_entitled_lead_org_ids)))));
CREATE POLICY "budget_document_ingests_agency_select" ON public."budget_document_ingests" AS PERMISSIVE FOR SELECT TO authenticated USING ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_entitled_lead_org_ids() AS current_user_entitled_lead_org_ids)))));
CREATE POLICY "budget_document_ingests_agency_update" ON public."budget_document_ingests" AS PERMISSIVE FOR UPDATE TO authenticated USING ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_entitled_lead_org_ids() AS current_user_entitled_lead_org_ids))))) WITH CHECK ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_entitled_lead_org_ids() AS current_user_entitled_lead_org_ids)))));
CREATE POLICY "budget_lines_org_delete" ON public."budget_lines" AS PERMISSIVE FOR DELETE TO authenticated USING ((((estimate IS NULL) OR (estimate = (0)::numeric)) AND (project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))))));
CREATE POLICY "budget_lines_org_insert" ON public."budget_lines" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "budget_lines_org_select" ON public."budget_lines" AS PERMISSIVE FOR SELECT TO authenticated USING ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "budget_lines_org_update" ON public."budget_lines" AS PERMISSIVE FOR UPDATE TO authenticated USING ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))))) WITH CHECK ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "budget_project_categories_org_delete" ON public."budget_project_categories" AS PERMISSIVE FOR DELETE TO authenticated USING ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "budget_project_categories_org_insert" ON public."budget_project_categories" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "budget_project_categories_org_select" ON public."budget_project_categories" AS PERMISSIVE FOR SELECT TO authenticated USING ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "budget_project_categories_org_update" ON public."budget_project_categories" AS PERMISSIVE FOR UPDATE TO authenticated USING ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))))) WITH CHECK ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "budget_template_categories_org_delete" ON public."budget_template_categories" AS PERMISSIVE FOR DELETE TO authenticated USING ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "budget_template_categories_org_insert" ON public."budget_template_categories" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "budget_template_categories_org_select" ON public."budget_template_categories" AS PERMISSIVE FOR SELECT TO authenticated USING ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "budget_template_categories_org_update" ON public."budget_template_categories" AS PERMISSIVE FOR UPDATE TO authenticated USING ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Agencies manage own client cash flow" ON public."client_cash_flow" AS PERMISSIVE FOR ALL TO authenticated USING ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Agencies manage own clients" ON public."clients" AS PERMISSIVE FOR ALL TO authenticated USING ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Admins can read contact submissions" ON public."contact_submissions" AS PERMISSIVE FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true)))));
CREATE POLICY "Anyone can insert contact submissions" ON public."contact_submissions" AS PERMISSIVE FOR INSERT TO anon,authenticated WITH CHECK (true);
CREATE POLICY "delivery_review_private_org_insert" ON public."delivery_review_private" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "delivery_review_private_org_select" ON public."delivery_review_private" AS PERMISSIVE FOR SELECT TO authenticated USING ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "delivery_review_private_org_update" ON public."delivery_review_private" AS PERMISSIVE FOR UPDATE TO authenticated USING ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Agencies manage own delivery review scores" ON public."delivery_review_scores" AS PERMISSIVE FOR ALL TO authenticated USING ((EXISTS ( SELECT 1
   FROM delivery_reviews r
  WHERE ((r.id = delivery_review_scores.review_id) AND (r.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM delivery_reviews r
  WHERE ((r.id = delivery_review_scores.review_id) AND (r.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)) AND (EXISTS ( SELECT 1
           FROM partnerships p
          WHERE ((p.id = r.partnership_id) AND (p.lead_org_id = r.org_id)))) AND (EXISTS ( SELECT 1
           FROM projects pr
          WHERE ((pr.id = r.project_id) AND (pr.org_id = r.org_id))))))));
CREATE POLICY "Agencies manage own delivery reviews" ON public."delivery_reviews" AS PERMISSIVE FOR ALL TO authenticated USING ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))) WITH CHECK (((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)) AND (EXISTS ( SELECT 1
   FROM partnerships p
  WHERE ((p.id = delivery_reviews.partnership_id) AND (p.lead_org_id = delivery_reviews.org_id)))) AND (EXISTS ( SELECT 1
   FROM projects pr
  WHERE ((pr.id = delivery_reviews.project_id) AND (pr.org_id = delivery_reviews.org_id)))) AND ((response_id IS NULL) OR (EXISTS ( SELECT 1
   FROM (partner_rfp_responses b
     JOIN partnerships pv ON ((pv.id = delivery_reviews.partnership_id)))
  WHERE ((b.id = delivery_reviews.response_id) AND (b.lead_org_id = delivery_reviews.org_id) AND (b.vendor_org_id = pv.vendor_org_id))))) AND ((assignment_id IS NULL) OR (EXISTS ( SELECT 1
   FROM project_assignments a
  WHERE ((a.id = delivery_reviews.assignment_id) AND (a.project_id = delivery_reviews.project_id) AND (a.partnership_id = delivery_reviews.partnership_id)))))));
CREATE POLICY "Partners view own complete delivery reviews" ON public."delivery_reviews" AS PERMISSIVE FOR SELECT TO authenticated USING (((status = 'complete'::text) AND (EXISTS ( SELECT 1
   FROM partnerships p
  WHERE ((p.id = delivery_reviews.partnership_id) AND (p.vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))))));
CREATE POLICY "Users manage their own email connections" ON public."email_connections" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));
CREATE POLICY "Partners can create requests" ON public."invitation_requests" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Partners can view own requests" ON public."invitation_requests" AS PERMISSIVE FOR SELECT TO authenticated USING ((vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "ledger_entries_org_insert" ON public."ledger_entries" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "ledger_entries_org_select" ON public."ledger_entries" AS PERMISSIVE FOR SELECT TO authenticated USING ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "ledger_entries_org_update" ON public."ledger_entries" AS PERMISSIVE FOR UPDATE TO authenticated USING ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))))) WITH CHECK ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "Counterparty reads whitelisted milestone events" ON public."milestone_events" AS PERMISSIVE FOR SELECT TO authenticated USING (((partnership_id IS NOT NULL) AND (event_type = ANY (vendor_visible_event_types())) AND (EXISTS ( SELECT 1
   FROM partnerships p
  WHERE ((p.id = milestone_events.partnership_id) AND (p.vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))))));
CREATE POLICY "Members insert own company milestone events" ON public."milestone_events" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((actor_side = 'agency'::text) AND (org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)) AND ((actor_id IS NULL) OR (actor_id = auth.uid())) AND ((partnership_id IS NULL) OR (EXISTS ( SELECT 1
   FROM partnerships p
  WHERE ((p.id = milestone_events.partnership_id) AND (p.lead_org_id = milestone_events.org_id)))))));
CREATE POLICY "Members read own company milestone events" ON public."milestone_events" AS PERMISSIVE FOR SELECT TO authenticated USING ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Vendors insert own company milestone events" ON public."milestone_events" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((actor_side = 'vendor'::text) AND (actor_id = auth.uid()) AND (actor_email IS NULL) AND (vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)) AND (event_type = ANY (vendor_emittable_event_types())) AND (((partnership_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM partnerships p
  WHERE ((p.id = milestone_events.partnership_id) AND (p.vendor_org_id = milestone_events.vendor_org_id) AND (p.lead_org_id = milestone_events.org_id))))) OR ((partnership_id IS NULL) AND (((subject_type = 'rfp_inbox'::text) AND (EXISTS ( SELECT 1
   FROM partner_rfp_inbox i
  WHERE ((i.id = milestone_events.subject_id) AND (i.vendor_org_id = milestone_events.vendor_org_id) AND (i.lead_org_id = milestone_events.org_id))))) OR ((subject_type = 'bid'::text) AND (EXISTS ( SELECT 1
   FROM (partner_rfp_responses r
     JOIN partner_rfp_inbox i ON ((i.id = r.inbox_item_id)))
  WHERE ((r.id = milestone_events.subject_id) AND (i.vendor_org_id = milestone_events.vendor_org_id) AND (i.lead_org_id = milestone_events.org_id))))))))));
CREATE POLICY "Agency can manage their MSAs" ON public."msa_agreements" AS PERMISSIVE FOR ALL TO authenticated USING ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))) WITH CHECK (((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)) AND ((partnership_id IS NULL) OR (EXISTS ( SELECT 1
   FROM partnerships p
  WHERE ((p.id = msa_agreements.partnership_id) AND (p.lead_org_id = msa_agreements.org_id)))))));
CREATE POLICY "Partners can view their MSAs" ON public."msa_agreements" AS PERMISSIVE FOR SELECT TO authenticated USING ((partnership_id IN ( SELECT p.id
   FROM partnerships p
  WHERE (p.vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "Scoped insert notifications" ON public."notifications" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((user_id = auth.uid()) OR (user_id IN ( SELECT current_user_org_member_user_ids() AS current_user_org_member_user_ids)) OR (user_id IN ( SELECT current_user_active_counterparty_user_ids() AS current_user_active_counterparty_user_ids)) OR (user_id IN ( SELECT current_user_commercial_counterparty_user_ids() AS current_user_commercial_counterparty_user_ids))));
CREATE POLICY "Users can update own notifications" ON public."notifications" AS PERMISSIVE FOR UPDATE TO authenticated USING ((user_id = auth.uid()));
CREATE POLICY "Users can view own notifications" ON public."notifications" AS PERMISSIVE FOR SELECT TO authenticated USING ((user_id = auth.uid()));
CREATE POLICY "Agencies manage onboarding deployments for own projects" ON public."onboarding_deployments" AS PERMISSIVE FOR ALL TO authenticated USING ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))))) WITH CHECK (((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))) AND (EXISTS ( SELECT 1
   FROM project_assignments pa
  WHERE ((pa.id = onboarding_deployments.assignment_id) AND (pa.project_id = onboarding_deployments.project_id))))));
CREATE POLICY "Partners read onboarding deployments for their assignments" ON public."onboarding_deployments" AS PERMISSIVE FOR SELECT TO authenticated USING ((assignment_id IN ( SELECT pa.id
   FROM (project_assignments pa
     JOIN partnerships p ON ((pa.partnership_id = p.id)))
  WHERE (p.vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "Agency full access package document rows" ON public."onboarding_package_documents" AS PERMISSIVE FOR ALL TO authenticated USING ((package_id IN ( SELECT op.id
   FROM (onboarding_packages op
     JOIN projects p ON ((p.id = op.project_id)))
  WHERE (p.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))))) WITH CHECK ((package_id IN ( SELECT op.id
   FROM (onboarding_packages op
     JOIN projects p ON ((p.id = op.project_id)))
  WHERE (p.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "Partner reads documents for their packages" ON public."onboarding_package_documents" AS PERMISSIVE FOR SELECT TO authenticated USING ((package_id IN ( SELECT op.id
   FROM onboarding_packages op
  WHERE (op.partnership_id IN ( SELECT p.id
           FROM partnerships p
          WHERE (p.vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))))));
CREATE POLICY "Agency full access onboarding packages for own projects" ON public."onboarding_packages" AS PERMISSIVE FOR ALL TO authenticated USING ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))))) WITH CHECK (((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))) AND (org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))));
CREATE POLICY "Partner reads onboarding packages for their partnership" ON public."onboarding_packages" AS PERMISSIVE FOR SELECT TO authenticated USING ((partnership_id IN ( SELECT p.id
   FROM partnerships p
  WHERE (p.vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "Partner updates review fields on own packages" ON public."onboarding_packages" AS PERMISSIVE FOR UPDATE TO authenticated USING ((partnership_id IN ( SELECT p.id
   FROM partnerships p
  WHERE (p.vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))))) WITH CHECK ((partnership_id IN ( SELECT p.id
   FROM partnerships p
  WHERE (p.vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "Invitees read their own invitation" ON public."org_invitations" AS PERMISSIVE FOR SELECT TO authenticated USING (((current_user_email() IS NOT NULL) AND (lower(btrim(email)) = lower(btrim(current_user_email())))));
CREATE POLICY "Org admins create invitations" ON public."org_invitations" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((org_id IN ( SELECT current_user_admin_org_ids() AS current_user_admin_org_ids)));
CREATE POLICY "Org admins manage their invitations" ON public."org_invitations" AS PERMISSIVE FOR UPDATE TO authenticated USING ((org_id IN ( SELECT current_user_admin_org_ids() AS current_user_admin_org_ids))) WITH CHECK ((org_id IN ( SELECT current_user_admin_org_ids() AS current_user_admin_org_ids)));
CREATE POLICY "Org admins read their invitations" ON public."org_invitations" AS PERMISSIVE FOR SELECT TO authenticated USING ((org_id IN ( SELECT current_user_admin_org_ids() AS current_user_admin_org_ids)));
CREATE POLICY "Members read their organization roster" ON public."org_members" AS PERMISSIVE FOR SELECT TO authenticated USING ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Members read their own membership row" ON public."org_members" AS PERMISSIVE FOR SELECT TO authenticated USING ((user_id = auth.uid()));
CREATE POLICY "Org admins remove members" ON public."org_members" AS PERMISSIVE FOR DELETE TO authenticated USING ((org_id IN ( SELECT current_user_admin_org_ids() AS current_user_admin_org_ids)));
CREATE POLICY "Members read counterparty organizations" ON public."organizations" AS PERMISSIVE FOR SELECT TO authenticated USING ((id IN ( SELECT current_user_counterparty_org_ids() AS current_user_counterparty_org_ids)));
CREATE POLICY "Members read their organizations" ON public."organizations" AS PERMISSIVE FOR SELECT TO authenticated USING ((id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Org admins update their organization" ON public."organizations" AS PERMISSIVE FOR UPDATE TO authenticated USING ((id IN ( SELECT current_user_admin_org_ids() AS current_user_admin_org_ids))) WITH CHECK ((id IN ( SELECT current_user_admin_org_ids() AS current_user_admin_org_ids)));
CREATE POLICY "Agencies can update requests to them" ON public."partner_access_requests" AS PERMISSIVE FOR UPDATE TO authenticated USING ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Agencies can view requests to them" ON public."partner_access_requests" AS PERMISSIVE FOR SELECT TO authenticated USING ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Partners can create requests" ON public."partner_access_requests" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Partners can view their requests" ON public."partner_access_requests" AS PERMISSIVE FOR SELECT TO authenticated USING ((vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Agencies insert partner RFP inbox rows" ON public."partner_rfp_inbox" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Agencies select own partner RFP inbox rows" ON public."partner_rfp_inbox" AS PERMISSIVE FOR SELECT TO authenticated USING ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Agencies update own partner RFP inbox rows" ON public."partner_rfp_inbox" AS PERMISSIVE FOR UPDATE TO authenticated USING ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Partners select inbox rows by partner_id" ON public."partner_rfp_inbox" AS PERMISSIVE FOR SELECT TO authenticated USING ((vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Partners select inbox rows by recipient email" ON public."partner_rfp_inbox" AS PERMISSIVE FOR SELECT TO authenticated USING (((recipient_email IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM profiles pr
  WHERE ((pr.id = auth.uid()) AND (lower(TRIM(BOTH FROM pr.email)) = lower(TRIM(BOTH FROM partner_rfp_inbox.recipient_email))))))));
CREATE POLICY "Partners update own inbox rows" ON public."partner_rfp_inbox" AS PERMISSIVE FOR UPDATE TO authenticated USING (((vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)) OR ((recipient_email IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM profiles pr
  WHERE ((pr.id = auth.uid()) AND (lower(btrim(pr.email)) = lower(btrim(partner_rfp_inbox.recipient_email))))))))) WITH CHECK ((((vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)) OR ((recipient_email IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM profiles pr
  WHERE ((pr.id = auth.uid()) AND (lower(btrim(pr.email)) = lower(btrim(partner_rfp_inbox.recipient_email)))))))) AND ((vendor_org_id IS NULL) OR (vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))) AND ((status = partner_rfp_inbox_status_before(id)) OR ((status = 'bid_submitted'::text) AND (partner_rfp_inbox_status_before(id) <> 'closed'::text) AND (partner_rfp_inbox_status_before(id) <> 'not_selected'::text)))));
CREATE POLICY "partner_rfp_response_private_org_insert" ON public."partner_rfp_response_private" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "partner_rfp_response_private_org_select" ON public."partner_rfp_response_private" AS PERMISSIVE FOR SELECT TO authenticated USING ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "partner_rfp_response_private_org_update" ON public."partner_rfp_response_private" AS PERMISSIVE FOR UPDATE TO authenticated USING ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Agencies read owned response versions" ON public."partner_rfp_response_versions" AS PERMISSIVE FOR SELECT TO authenticated USING ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Partners insert own response versions" ON public."partner_rfp_response_versions" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)) AND (EXISTS ( SELECT 1
   FROM partner_rfp_responses b
  WHERE ((b.id = partner_rfp_response_versions.response_id) AND (b.vendor_org_id = partner_rfp_response_versions.vendor_org_id) AND (b.lead_org_id = partner_rfp_response_versions.lead_org_id))))));
CREATE POLICY "Partners read own response versions" ON public."partner_rfp_response_versions" AS PERMISSIVE FOR SELECT TO authenticated USING ((vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Agencies select RFP responses they own" ON public."partner_rfp_responses" AS PERMISSIVE FOR SELECT TO authenticated USING ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Agencies update response status and feedback" ON public."partner_rfp_responses" AS PERMISSIVE FOR UPDATE TO authenticated USING ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Partners insert RFP responses for their inbox" ON public."partner_rfp_responses" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)) AND (EXISTS ( SELECT 1
   FROM partner_rfp_inbox i
  WHERE ((i.id = partner_rfp_responses.inbox_item_id) AND (i.lead_org_id = partner_rfp_responses.lead_org_id) AND ((i.vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)) OR ((i.recipient_email IS NOT NULL) AND (EXISTS ( SELECT 1
           FROM profiles pr
          WHERE ((pr.id = auth.uid()) AND (lower(btrim(pr.email)) = lower(btrim(i.recipient_email)))))))))))));
CREATE POLICY "Partners read response status and feedback" ON public."partner_rfp_responses" AS PERMISSIVE FOR SELECT TO authenticated USING ((vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Partners select own RFP responses" ON public."partner_rfp_responses" AS PERMISSIVE FOR SELECT TO authenticated USING ((vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Partners update own RFP responses" ON public."partner_rfp_responses" AS PERMISSIVE FOR UPDATE TO authenticated USING ((vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Agencies can resolve status updates" ON public."partner_status_updates" AS PERMISSIVE FOR UPDATE TO authenticated USING ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "Agencies can view status updates for their projects" ON public."partner_status_updates" AS PERMISSIVE FOR SELECT TO authenticated USING ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "Partners can insert their own status updates" ON public."partner_status_updates" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((partnership_id IN ( SELECT p.id
   FROM partnerships p
  WHERE (p.vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "Partners can update their own status updates" ON public."partner_status_updates" AS PERMISSIVE FOR UPDATE TO authenticated USING ((partnership_id IN ( SELECT p.id
   FROM partnerships p
  WHERE (p.vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "Partners can view their own status updates" ON public."partner_status_updates" AS PERMISSIVE FOR SELECT TO authenticated USING ((partnership_id IN ( SELECT p.id
   FROM partnerships p
  WHERE (p.vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "Agencies can remove their vouch" ON public."partner_vouches" AS PERMISSIVE FOR DELETE TO authenticated USING ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Agencies can vouch" ON public."partner_vouches" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)) AND (vendor_org_id <> lead_org_id)));
CREATE POLICY "Vouchers read their own company vouches" ON public."partner_vouches" AS PERMISSIVE FOR SELECT TO authenticated USING ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "partnership_owners_lead_insert" ON public."partnership_owners" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((added_by = auth.uid()) AND (partnership_id IN ( SELECT p.id
   FROM partnerships p
  WHERE (p.lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))))));
CREATE POLICY "partnership_owners_lead_select" ON public."partnership_owners" AS PERMISSIVE FOR SELECT TO authenticated USING ((partnership_id IN ( SELECT p.id
   FROM partnerships p
  WHERE (p.lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "partnership_private_notes_org_insert" ON public."partnership_private_notes" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "partnership_private_notes_org_select" ON public."partnership_private_notes" AS PERMISSIVE FOR SELECT TO authenticated USING ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "partnership_private_notes_org_update" ON public."partnership_private_notes" AS PERMISSIVE FOR UPDATE TO authenticated USING ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "partnership_private_reliability_org_insert" ON public."partnership_private_reliability" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "partnership_private_reliability_org_select" ON public."partnership_private_reliability" AS PERMISSIVE FOR SELECT TO authenticated USING ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "partnership_private_reliability_org_update" ON public."partnership_private_reliability" AS PERMISSIVE FOR UPDATE TO authenticated USING ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Users can insert their own context" ON public."partnership_profile_context" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((user_id = auth.uid()));
CREATE POLICY "Users can read their own context" ON public."partnership_profile_context" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((user_id = auth.uid()));
CREATE POLICY "Users can update their own context" ON public."partnership_profile_context" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((user_id = auth.uid()));
CREATE POLICY "Agencies can create partnerships" ON public."partnerships" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)) AND ((vendor_org_id IS NULL) OR org_has_member_with_email(vendor_org_id, partner_email)) AND ((vendor_org_id IS NULL) OR (vendor_org_id <> lead_org_id))));
CREATE POLICY "Agencies can update their partnerships" ON public."partnerships" AS PERMISSIVE FOR UPDATE TO authenticated USING ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Agencies can view their partnerships" ON public."partnerships" AS PERMISSIVE FOR SELECT TO authenticated USING ((lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Partners can claim partnership by email" ON public."partnerships" AS PERMISSIVE FOR UPDATE TO authenticated USING (((vendor_org_id IS NULL) AND (partner_email IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM profiles pr
  WHERE ((pr.id = auth.uid()) AND (pr.email IS NOT NULL) AND (lower(btrim(pr.email)) = lower(btrim(partnerships.partner_email)))))))) WITH CHECK ((vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Partners can update partnership status" ON public."partnerships" AS PERMISSIVE FOR UPDATE TO authenticated USING ((vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Partners can view their partnerships" ON public."partnerships" AS PERMISSIVE FOR SELECT TO authenticated USING ((vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Agency can manage payment milestones" ON public."payment_milestones" AS PERMISSIVE FOR ALL TO authenticated USING ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))))) WITH CHECK (((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))) AND (EXISTS ( SELECT 1
   FROM (partnerships p
     JOIN projects pr ON ((p.lead_org_id = pr.org_id)))
  WHERE ((p.id = payment_milestones.partnership_id) AND (pr.id = payment_milestones.project_id))))));
CREATE POLICY "Partners can view their payment milestones" ON public."payment_milestones" AS PERMISSIVE FOR SELECT TO authenticated USING ((partnership_id IN ( SELECT p.id
   FROM partnerships p
  WHERE (p.vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "Partners read payment milestones for their partnerships" ON public."payment_milestones" AS PERMISSIVE FOR SELECT TO authenticated USING (((partnership_id IS NOT NULL) AND (partnership_id IN ( SELECT p.id
   FROM partnerships p
  WHERE (p.vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))))));
CREATE POLICY "Partners read their payment milestones" ON public."payment_milestones" AS PERMISSIVE FOR SELECT TO authenticated USING ((partnership_id IN ( SELECT p.id
   FROM partnerships p
  WHERE (p.vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "Enable insert for authenticated users only" ON public."profiles" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = id));
CREATE POLICY "Users can update own profile" ON public."profiles" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((auth.uid() = id));
CREATE POLICY "Users can view profiles of partnership members" ON public."profiles" AS PERMISSIVE FOR SELECT TO authenticated USING (((id = auth.uid()) OR (id IN ( SELECT current_user_visible_profile_ids() AS current_user_visible_profile_ids))));
CREATE POLICY "assignments_agency_all" ON public."project_assignments" AS PERMISSIVE FOR ALL TO authenticated USING ((partnership_id IN ( SELECT p.id
   FROM partnerships p
  WHERE (p.lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))))) WITH CHECK ((partnership_id IN ( SELECT p.id
   FROM partnerships p
  WHERE (p.lead_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "assignments_partner_select" ON public."project_assignments" AS PERMISSIVE FOR SELECT TO authenticated USING ((partnership_id IN ( SELECT p.id
   FROM partnerships p
  WHERE (p.vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "assignments_partner_update" ON public."project_assignments" AS PERMISSIVE FOR UPDATE TO authenticated USING ((partnership_id IN ( SELECT p.id
   FROM partnerships p
  WHERE (p.vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))))) WITH CHECK ((partnership_id IN ( SELECT p.id
   FROM partnerships p
  WHERE (p.vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "Agencies can view documents for their projects" ON public."project_documents" AS PERMISSIVE FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM projects p
  WHERE ((p.id = project_documents.project_id) AND (p.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))))));
CREATE POLICY "Partners can view documents for their assignments" ON public."project_documents" AS PERMISSIVE FOR SELECT TO authenticated USING ((((visibility = 'all_partners'::text) AND (project_id IN ( SELECT ((v.project ->> 'id'::text))::uuid AS uuid
   FROM vendor_awarded_projects() v(project)))) OR ((visibility = 'assignment'::text) AND (EXISTS ( SELECT 1
   FROM (project_assignments pa
     JOIN partnerships p ON ((pa.partnership_id = p.id)))
  WHERE ((pa.id = project_documents.assignment_id) AND (pa.project_id = project_documents.project_id) AND (p.vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))))))));
CREATE POLICY "Uploaders can delete their documents" ON public."project_documents" AS PERMISSIVE FOR DELETE TO authenticated USING ((uploaded_by = auth.uid()));
CREATE POLICY "Users can upload documents to projects they are on" ON public."project_documents" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((uploaded_by = auth.uid()) AND ((EXISTS ( SELECT 1
   FROM projects p
  WHERE ((p.id = project_documents.project_id) AND (p.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))))) OR (EXISTS ( SELECT 1
   FROM (project_assignments pa
     JOIN partnerships pt ON ((pt.id = pa.partnership_id)))
  WHERE ((pa.project_id = project_documents.project_id) AND (pt.vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))))) AND ((assignment_id IS NULL) OR (EXISTS ( SELECT 1
   FROM project_assignments pa2
  WHERE ((pa2.id = project_documents.assignment_id) AND (pa2.project_id = project_documents.project_id)))))));
CREATE POLICY "project_leads_org_insert" ON public."project_leads" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "project_leads_org_select" ON public."project_leads" AS PERMISSIVE FOR SELECT TO authenticated USING ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "project_leads_org_update" ON public."project_leads" AS PERMISSIVE FOR UPDATE TO authenticated USING (((role = 'lead'::text) AND (project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))))) WITH CHECK (((role = 'lead'::text) AND (project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))))));
CREATE POLICY "Agencies can view messages for their projects" ON public."project_messages" AS PERMISSIVE FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM projects p
  WHERE ((p.id = project_messages.project_id) AND (p.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))))));
CREATE POLICY "Partners can view messages for their assignments" ON public."project_messages" AS PERMISSIVE FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM (project_assignments pa
     JOIN partnerships p ON ((pa.partnership_id = p.id)))
  WHERE ((pa.id = project_messages.assignment_id) AND (pa.project_id = project_messages.project_id) AND (p.vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))))));
CREATE POLICY "Users can send messages on projects they are on" ON public."project_messages" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((sender_id = auth.uid()) AND ((EXISTS ( SELECT 1
   FROM projects p
  WHERE ((p.id = project_messages.project_id) AND (p.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))))) OR (EXISTS ( SELECT 1
   FROM (project_assignments pa
     JOIN partnerships pt ON ((pt.id = pa.partnership_id)))
  WHERE ((pa.project_id = project_messages.project_id) AND (pt.vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))))) AND ((assignment_id IS NULL) OR (EXISTS ( SELECT 1
   FROM project_assignments pa2
  WHERE ((pa2.id = project_messages.assignment_id) AND (pa2.project_id = project_messages.project_id)))))));
CREATE POLICY "projects_agency_delete" ON public."projects" AS PERMISSIVE FOR DELETE TO authenticated USING ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "projects_agency_insert" ON public."projects" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "projects_agency_select" ON public."projects" AS PERMISSIVE FOR SELECT TO authenticated USING ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "projects_agency_update" ON public."projects" AS PERMISSIVE FOR UPDATE TO authenticated USING ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "Agency can manage their own tokens" ON public."rfp_magic_tokens" AS PERMISSIVE FOR ALL TO authenticated USING ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))) WITH CHECK (((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)) AND ((project_id IS NULL) OR (EXISTS ( SELECT 1
   FROM projects pr
  WHERE ((pr.id = rfp_magic_tokens.project_id) AND (pr.org_id = rfp_magic_tokens.org_id)))))));
CREATE POLICY "rfp_record_lines_entitled_insert" ON public."rfp_record_lines" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((lead_org_id IN ( SELECT current_user_entitled_lead_org_ids() AS current_user_entitled_lead_org_ids)));
CREATE POLICY "rfp_record_lines_entitled_select" ON public."rfp_record_lines" AS PERMISSIVE FOR SELECT TO authenticated USING ((lead_org_id IN ( SELECT current_user_entitled_lead_org_ids() AS current_user_entitled_lead_org_ids)));
CREATE POLICY "rfp_record_lines_entitled_update" ON public."rfp_record_lines" AS PERMISSIVE FOR UPDATE TO authenticated USING ((lead_org_id IN ( SELECT current_user_entitled_lead_org_ids() AS current_user_entitled_lead_org_ids))) WITH CHECK ((lead_org_id IN ( SELECT current_user_entitled_lead_org_ids() AS current_user_entitled_lead_org_ids)));
CREATE POLICY "rfp_records_entitled_insert" ON public."rfp_records" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((lead_org_id IN ( SELECT current_user_entitled_lead_org_ids() AS current_user_entitled_lead_org_ids)) AND ((project_id IS NULL) OR (EXISTS ( SELECT 1
   FROM projects pr
  WHERE ((pr.id = rfp_records.project_id) AND (pr.org_id = rfp_records.lead_org_id)))))));
CREATE POLICY "rfp_records_entitled_select" ON public."rfp_records" AS PERMISSIVE FOR SELECT TO authenticated USING ((lead_org_id IN ( SELECT current_user_entitled_lead_org_ids() AS current_user_entitled_lead_org_ids)));
CREATE POLICY "rfp_records_entitled_update" ON public."rfp_records" AS PERMISSIVE FOR UPDATE TO authenticated USING ((lead_org_id IN ( SELECT current_user_entitled_lead_org_ids() AS current_user_entitled_lead_org_ids))) WITH CHECK (((lead_org_id IN ( SELECT current_user_entitled_lead_org_ids() AS current_user_entitled_lead_org_ids)) AND ((project_id IS NULL) OR (EXISTS ( SELECT 1
   FROM projects pr
  WHERE ((pr.id = rfp_records.project_id) AND (pr.org_id = rfp_records.lead_org_id)))))));
CREATE POLICY "source_documents_org_insert" ON public."source_documents" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((uploader_side = 'agency'::text) AND (project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))))));
CREATE POLICY "source_documents_org_select" ON public."source_documents" AS PERMISSIVE FOR SELECT TO authenticated USING ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "source_documents_org_update" ON public."source_documents" AS PERMISSIVE FOR UPDATE TO authenticated USING ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))))) WITH CHECK ((project_id IN ( SELECT pr.id
   FROM projects pr
  WHERE (pr.org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)))));
CREATE POLICY "source_documents_vendor_select" ON public."source_documents" AS PERMISSIVE FOR SELECT TO authenticated USING (((partnership_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM partnerships ps
  WHERE ((ps.id = source_documents.partnership_id) AND (ps.vendor_org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)) AND ((source_documents.uploader_side = 'vendor'::text) OR (source_documents.visible_to_vendor AND (ps.status = ANY (ARRAY['active'::text, 'suspended'::text])))))))));
CREATE POLICY "Agencies manage own usage tracking" ON public."usage_tracking" AS PERMISSIVE FOR ALL TO authenticated USING ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((org_id IN ( SELECT current_user_org_ids() AS current_user_org_ids)));
CREATE POLICY "vendor_expertise_assignments_entitled_delete" ON public."vendor_expertise_assignments" AS PERMISSIVE FOR DELETE TO authenticated USING ((lead_org_id IN ( SELECT current_user_entitled_lead_org_ids() AS current_user_entitled_lead_org_ids)));
CREATE POLICY "vendor_expertise_assignments_entitled_insert" ON public."vendor_expertise_assignments" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((lead_org_id IN ( SELECT current_user_entitled_lead_org_ids() AS current_user_entitled_lead_org_ids)) AND (EXISTS ( SELECT 1
   FROM partnerships p
  WHERE ((p.id = vendor_expertise_assignments.partnership_id) AND (p.lead_org_id = vendor_expertise_assignments.lead_org_id))))));
CREATE POLICY "vendor_expertise_assignments_entitled_select" ON public."vendor_expertise_assignments" AS PERMISSIVE FOR SELECT TO authenticated USING ((lead_org_id IN ( SELECT current_user_entitled_lead_org_ids() AS current_user_entitled_lead_org_ids)));
CREATE POLICY "vendor_expertise_tags_admin_delete" ON public."vendor_expertise_tags" AS PERMISSIVE FOR DELETE TO authenticated USING (((lead_org_id IN ( SELECT current_user_entitled_lead_org_ids() AS current_user_entitled_lead_org_ids)) AND (lead_org_id IN ( SELECT current_user_admin_org_ids() AS current_user_admin_org_ids))));
CREATE POLICY "vendor_expertise_tags_admin_update" ON public."vendor_expertise_tags" AS PERMISSIVE FOR UPDATE TO authenticated USING (((lead_org_id IN ( SELECT current_user_entitled_lead_org_ids() AS current_user_entitled_lead_org_ids)) AND (lead_org_id IN ( SELECT current_user_admin_org_ids() AS current_user_admin_org_ids)))) WITH CHECK (((lead_org_id IN ( SELECT current_user_entitled_lead_org_ids() AS current_user_entitled_lead_org_ids)) AND (lead_org_id IN ( SELECT current_user_admin_org_ids() AS current_user_admin_org_ids))));
CREATE POLICY "vendor_expertise_tags_entitled_insert" ON public."vendor_expertise_tags" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((lead_org_id IN ( SELECT current_user_entitled_lead_org_ids() AS current_user_entitled_lead_org_ids)));
CREATE POLICY "vendor_expertise_tags_entitled_select" ON public."vendor_expertise_tags" AS PERMISSIVE FOR SELECT TO authenticated USING ((lead_org_id IN ( SELECT current_user_entitled_lead_org_ids() AS current_user_entitled_lead_org_ids)));
COMMIT;
NOTIFY pgrst, 'reload schema';
SELECT 'STAGING MATCHES PRODUCTION' AS result,
  (SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r') AS tables_expect_59,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public') AS access_rules_expect_163;
