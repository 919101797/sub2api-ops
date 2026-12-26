CREATE ROLE sub2api_ops_writer;
CREATE ROLE sub2api_ops_relay;
CREATE TABLE users (id bigint, email varchar, status varchar, deleted_at timestamptz);
CREATE TABLE groups (id bigint, name varchar);
CREATE TABLE api_keys (id bigint, user_id bigint, group_id bigint, key text, name varchar, status varchar, deleted_at timestamptz);
CREATE TABLE user_subscriptions (id bigint, user_id bigint, group_id bigint, status varchar, deleted_at timestamptz, expires_at timestamptz, assigned_at timestamptz);
CREATE TABLE content_moderation_logs (
  id bigserial PRIMARY KEY, request_id varchar(128), created_at timestamptz,
  user_id bigint, user_email varchar, api_key_id bigint, api_key_name varchar, group_id bigint, group_name varchar,
  endpoint varchar DEFAULT '/v1/responses', model varchar, input_excerpt text, flagged boolean,
  highest_category varchar, highest_score numeric, action varchar, matched_keyword varchar, auto_banned boolean, error text
);
CREATE INDEX ON content_moderation_logs(created_at);
ALTER TABLE users ADD COLUMN username text, ADD COLUMN concurrency int, ADD COLUMN rpm_limit int;
INSERT INTO users VALUES (1,'ops@example.test','active',NULL,'ops',3,30);
INSERT INTO groups VALUES(12,'fixture');
INSERT INTO user_subscriptions VALUES(1,1,12,'active',NULL,NOW()+interval '1 week',NOW());
CREATE TABLE usage_logs(account_id bigint,user_id bigint,model text,input_tokens int,output_tokens int,cache_read_tokens int,cache_creation_tokens int,actual_cost numeric,first_token_ms int,duration_ms int,openai_ws_mode boolean,request_type int,stream boolean,created_at timestamptz);
INSERT INTO usage_logs VALUES(123,1,'test',100,50,100,0,1.2,200,1200,true,3,true,NOW()-interval '1 minute');
