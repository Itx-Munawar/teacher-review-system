// Flags shared between the schema bootstrap, background jobs and routes.
// They start false so a request that arrives while the database is still
// migrating degrades gracefully instead of erroring.

module.exports = {
    // admins.token_version exists (session revocation is enforced).
    adminTokenVersionReady: false,
    // search_gaps table exists.
    searchGapsReady: false,
    // reviews.moderation_flag exists.
    reviewModerationColumnReady: false,
    // reviews.deleted_at exists (admin delete is a soft delete + restore;
    // until then every query skips the deleted_at predicate and delete
    // falls back to a hard DELETE - see lib/softDelete.js).
    reviewDeletedAtReady: false,
    // questions.moderation_flag and question_answers.moderation_flag exist.
    qaModerationColumnReady: false,
    // reviews quality/attendance/grading rating columns exist.
    starRatingsReady: false,
    // chat_usage_daily and chat_feedback tables exist.
    chatUsageReady: false,
    // review_replies table exists.
    reviewRepliesReady: false,
    // review_votes table and reviews.helpful_count exist.
    reviewVotesReady: false,
    // chat_answer_cache table exists.
    chatCacheReady: false,
    // teacher_summaries table exists.
    teacherSummariesReady: false,
    // ai_usage_daily table exists (global daily AI budget is enforced).
    aiBudgetReady: false,
    // error_logs table exists.
    errorLogsReady: false,
    // site_visits_daily, teacher_views_daily and search_terms_daily exist.
    analyticsReady: false,
    // schema_migrations table exists (one-time jobs fail closed without it).
    migrationsReady: false,
    // schema bootstrap finished and every boot job made its first attempt.
    bootstrapDone: false,
    // retroactive review filter sweep has run.
    reviewSweepDone: false,
    // retroactive Q&A filter sweep has run.
    qaSweepDone: false
};
