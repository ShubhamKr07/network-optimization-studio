-- IPD1 production schema change (Instructor Panel Phase 1). Runbook: docs/ops/ipd1-schema-push.md
-- Generated from a drizzle-kit-built local database, then edited: session SET lines, psql meta-commands and
-- SET transaction_timeout removed (production is PostgreSQL 16). Everything runs in ONE transaction.
BEGIN;
--
-- PostgreSQL database dump
--

-- Dumped from database version 18.4 (Homebrew)
-- Dumped by pg_dump version 18.4 (Homebrew)

--
-- Name: app_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.app_settings (
    key character varying NOT NULL,
    value jsonb NOT NULL,
    updated_by character varying,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: cohort_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cohort_members (
    id integer NOT NULL,
    cohort_id integer NOT NULL,
    user_id character varying,
    email character varying NOT NULL,
    invite_token_hash character varying,
    invite_sent_at timestamp with time zone,
    invite_ends_at timestamp with time zone,
    joined_at timestamp with time zone,
    left_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: cohort_members_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.cohort_members_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: cohort_members_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.cohort_members_id_seq OWNED BY public.cohort_members.id;

--
-- Name: cohorts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cohorts (
    id integer NOT NULL,
    instructor_id character varying NOT NULL,
    name character varying(120) NOT NULL,
    term character varying(60),
    student_domain character varying(253),
    link_code character varying NOT NULL,
    link_on boolean DEFAULT true NOT NULL,
    models_off text[] DEFAULT '{}'::text[] NOT NULL,
    mistake_min_share smallint DEFAULT 25 NOT NULL,
    mistake_min_students smallint DEFAULT 2 NOT NULL,
    topic_min_share smallint DEFAULT 25 NOT NULL,
    topic_min_students smallint DEFAULT 2 NOT NULL,
    touched_at timestamp with time zone DEFAULT now() NOT NULL,
    expiry_warned_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CK_cohorts_mistake_share" CHECK (((mistake_min_share >= 1) AND (mistake_min_share <= 100))),
    CONSTRAINT "CK_cohorts_mistake_students" CHECK ((mistake_min_students >= 2)),
    CONSTRAINT "CK_cohorts_name" CHECK ((length(btrim((name)::text)) > 0)),
    CONSTRAINT "CK_cohorts_topic_share" CHECK (((topic_min_share >= 1) AND (topic_min_share <= 100))),
    CONSTRAINT "CK_cohorts_topic_students" CHECK ((topic_min_students >= 2))
);

--
-- Name: cohorts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.cohorts_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: cohorts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.cohorts_id_seq OWNED BY public.cohorts.id;

--
-- Name: email_codes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.email_codes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    purpose character varying NOT NULL,
    email character varying NOT NULL,
    user_id character varying,
    payload jsonb NOT NULL,
    code_hash character varying NOT NULL,
    browser_hash character varying NOT NULL,
    code_ends_at timestamp with time zone NOT NULL,
    tries smallint DEFAULT 0 NOT NULL,
    sends smallint DEFAULT 1 NOT NULL,
    window_started_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CK_email_codes_purpose" CHECK (((purpose)::text = ANY ((ARRAY['signup'::character varying, 'instructor_request'::character varying])::text[])))
);

--
-- Name: instructor_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.instructor_requests (
    id integer NOT NULL,
    user_id character varying NOT NULL,
    faculty_url character varying(2048) NOT NULL,
    check_result character varying NOT NULL,
    flag_reason character varying,
    status character varying DEFAULT 'waiting'::character varying NOT NULL,
    decided_by character varying,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CK_instructor_requests_check_result" CHECK (((check_result)::text = ANY ((ARRAY['pass'::character varying, 'flag'::character varying])::text[]))),
    CONSTRAINT "CK_instructor_requests_status" CHECK (((status)::text = ANY ((ARRAY['waiting'::character varying, 'approved'::character varying, 'declined'::character varying])::text[]))),
    CONSTRAINT "CK_instructor_requests_url" CHECK (((faculty_url)::text ~* '^https?://'::text))
);

--
-- Name: instructor_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.instructor_requests_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: instructor_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.instructor_requests_id_seq OWNED BY public.instructor_requests.id;

--
-- Name: cohort_members id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cohort_members ALTER COLUMN id SET DEFAULT nextval('public.cohort_members_id_seq'::regclass);

--
-- Name: cohorts id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cohorts ALTER COLUMN id SET DEFAULT nextval('public.cohorts_id_seq'::regclass);

--
-- Name: instructor_requests id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.instructor_requests ALTER COLUMN id SET DEFAULT nextval('public.instructor_requests_id_seq'::regclass);

--
-- Name: app_settings app_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.app_settings
    ADD CONSTRAINT app_settings_pkey PRIMARY KEY (key);

--
-- Name: cohort_members cohort_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cohort_members
    ADD CONSTRAINT cohort_members_pkey PRIMARY KEY (id);

--
-- Name: cohorts cohorts_link_code_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cohorts
    ADD CONSTRAINT cohorts_link_code_unique UNIQUE (link_code);

--
-- Name: cohorts cohorts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cohorts
    ADD CONSTRAINT cohorts_pkey PRIMARY KEY (id);

--
-- Name: email_codes email_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_codes
    ADD CONSTRAINT email_codes_pkey PRIMARY KEY (id);

--
-- Name: instructor_requests instructor_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.instructor_requests
    ADD CONSTRAINT instructor_requests_pkey PRIMARY KEY (id);

--
-- Name: IDX_cohort_members_cohort; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_cohort_members_cohort" ON public.cohort_members USING btree (cohort_id);

--
-- Name: IDX_cohorts_instructor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_cohorts_instructor" ON public.cohorts USING btree (instructor_id);

--
-- Name: UQ_cohort_members_open_class; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "UQ_cohort_members_open_class" ON public.cohort_members USING btree (user_id) WHERE ((joined_at IS NOT NULL) AND (left_at IS NULL));

--
-- Name: UQ_cohort_members_open_email; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "UQ_cohort_members_open_email" ON public.cohort_members USING btree (cohort_id, email) WHERE (left_at IS NULL);

--
-- Name: UQ_email_codes_purpose_email; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "UQ_email_codes_purpose_email" ON public.email_codes USING btree (purpose, email);

--
-- Name: UQ_instructor_requests_waiting; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "UQ_instructor_requests_waiting" ON public.instructor_requests USING btree (user_id) WHERE ((status)::text = 'waiting'::text);

--
-- Name: app_settings app_settings_updated_by_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.app_settings
    ADD CONSTRAINT app_settings_updated_by_users_id_fk FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;

--
-- Name: cohort_members cohort_members_cohort_id_cohorts_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cohort_members
    ADD CONSTRAINT cohort_members_cohort_id_cohorts_id_fk FOREIGN KEY (cohort_id) REFERENCES public.cohorts(id) ON DELETE CASCADE;

--
-- Name: cohort_members cohort_members_user_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cohort_members
    ADD CONSTRAINT cohort_members_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: cohorts cohorts_instructor_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cohorts
    ADD CONSTRAINT cohorts_instructor_id_users_id_fk FOREIGN KEY (instructor_id) REFERENCES public.users(id) ON DELETE RESTRICT;

--
-- Name: email_codes email_codes_user_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_codes
    ADD CONSTRAINT email_codes_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: instructor_requests instructor_requests_decided_by_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.instructor_requests
    ADD CONSTRAINT instructor_requests_decided_by_users_id_fk FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;

--
-- Name: instructor_requests instructor_requests_user_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.instructor_requests
    ADD CONSTRAINT instructor_requests_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- PostgreSQL database dump complete
--


-- solve_jobs: scenario_id becomes nullable with ON DELETE SET NULL; new nullable changed_inputs.
-- FK name is drizzle's default, confirmed on local and on the pre-branch schema (63997959).
ALTER TABLE public.solve_jobs DROP CONSTRAINT solve_jobs_scenario_id_scenarios_id_fk;
ALTER TABLE public.solve_jobs ALTER COLUMN scenario_id DROP NOT NULL;
ALTER TABLE public.solve_jobs ADD CONSTRAINT solve_jobs_scenario_id_scenarios_id_fk FOREIGN KEY (scenario_id) REFERENCES public.scenarios(id) ON DELETE SET NULL;
ALTER TABLE public.solve_jobs ADD COLUMN changed_inputs text[];

COMMIT;
