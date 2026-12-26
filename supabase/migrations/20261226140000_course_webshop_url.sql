-- Webshop page of a course, shown on the training calendar for published sessions.
-- One page per seminar number. Null means no webshop page is on record.
alter table academy_v2.courses
  add column if not exists webshop_url text
  constraint courses_webshop_url_check check (webshop_url is null or (webshop_url ~ '^https://[^[:space:]]+$' and char_length(webshop_url) <= 500));

comment on column academy_v2.courses.webshop_url is 'Public webshop page of the course. Null when no page is on record.';
