// Soft-delete + restore reviews, and Q&A moderation_flag persistence.
// Black-box like the other API tests; skipped without TEST_DB_HOST.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const {
    SKIP, resetDatabase, dbQuery, startServer, createClient, createAdminAndLogin
} = require('../testing/apiHarness');

describe('soft-delete reviews API', { skip: SKIP }, () => {
    let server;
    let admin;
    let pub;
    let teacherId;
    let otherTeacherId;
    let reviewId;

    before(async () => {
        await resetDatabase();
        const t = await dbQuery("INSERT INTO teachers (name, department) VALUES ('Sana Iqbal', 'School of Law')");
        teacherId = t.insertId;
        const other = await dbQuery("INSERT INTO teachers (name, department) VALUES ('Omar Farooq', 'School of Law')");
        otherTeacherId = other.insertId;
        const r = await dbQuery(
            `INSERT INTO reviews (teacher_id, comment, user_name, courses, is_approved, quality_rating, attendance_rating, grading_rating)
             VALUES (?, 'Strict but fair in every exam.', 'Ali', '["Contract Law"]', 1, 4, 2, 5)`,
            [teacherId]
        );
        reviewId = r.insertId;
        server = await startServer();
        await server.waitForBootJobs();
        admin = await createAdminAndLogin(server.baseUrl);
        pub = createClient(server.baseUrl);
        await pub.primeCsrf();
        // An approved reply + a helpful vote, to prove both survive delete/restore.
        await dbQuery(
            "INSERT INTO review_replies (review_id, reply, user_name, is_approved) VALUES (?, 'Agreed, marking is fair.', 'Bee', 1)",
            [reviewId]
        );
        const vote = await pub.post(`/api/reviews/${reviewId}/helpful`, {});
        assert.equal(vote.status, 200);
        assert.equal(vote.body.helpful_count, 1);
    });

    after(async () => {
        if (server) await server.stop();
    });

    it('review is public before deletion', async () => {
        const detail = await pub.get(`/api/teachers/${teacherId}`);
        assert.equal(detail.body.total_reviews, 1);
        assert.equal(detail.body.reviews[0].id, reviewId);
        assert.equal(detail.body.reviews[0].replies.length, 1);
        assert.equal(detail.body.teacher.avg_quality, 4);
        assert.equal(detail.body.teacher.rating_count, 1);

        const list = await pub.get('/api/teachers?limit=50');
        assert.equal(list.body.teachers.find((t) => t.id === teacherId).review_count, 1);
        const search = await pub.get('/api/teachers/search?q=Sana%20Iqbal');
        assert.equal(search.body[0].review_count, 1);
        const related = await pub.get(`/api/teachers/${otherTeacherId}/related`);
        assert.equal(related.body.find((t) => t.id === teacherId).review_count, 1);
        const stats = await pub.get('/api/stats');
        assert.equal(stats.body.reviews, 1);
        const seo = await pub.get(`/seo/teacher/${teacherId}`);
        assert.match(seo.text, /1 anonymous student review/);
    });

    it('admin delete soft-deletes and hides the review everywhere', async () => {
        const res = await admin.del(`/api/admin/reviews/${reviewId}`);
        assert.equal(res.status, 200);
        assert.equal(res.body.soft_deleted, true);

        const [row] = await dbQuery('SELECT deleted_at, is_approved, helpful_count FROM reviews WHERE id = ?', [reviewId]);
        assert.ok(row.deleted_at, 'row kept with deleted_at stamped');
        assert.equal(Number(row.is_approved), 1, 'approval state preserved for restore');
        assert.equal(Number(row.helpful_count), 1, 'helpful votes preserved');

        const detail = await pub.get(`/api/teachers/${teacherId}`);
        assert.equal(detail.body.total_reviews, 0);
        assert.equal(detail.body.reviews.length, 0);
        assert.equal(detail.body.teacher.avg_quality, null);
        assert.equal(detail.body.teacher.rating_count, 0);
        assert.deepEqual(detail.body.course_counts, []);

        const list = await pub.get('/api/teachers?limit=50');
        assert.equal(list.body.teachers.find((t) => t.id === teacherId).review_count, 0);
        const search = await pub.get('/api/teachers/search?q=Sana%20Iqbal');
        assert.equal(search.body[0].review_count, 0);
        const related = await pub.get(`/api/teachers/${otherTeacherId}/related`);
        assert.equal(related.body.find((t) => t.id === teacherId).review_count, 0);
        const stats = await pub.get('/api/stats');
        assert.equal(stats.body.reviews, 0);
        assert.equal(stats.body.reviewed_teachers, 0);
        const seo = await pub.get(`/seo/teacher/${teacherId}`);
        assert.match(seo.text, /No reviews yet/);
        const sitemap = await pub.get('/sitemap.xml');
        assert.equal(sitemap.status, 200);

        // Helpful / reply endpoints treat it as gone.
        assert.equal((await pub.post(`/api/reviews/${reviewId}/helpful`, {})).status, 404);
        assert.equal((await pub.post(`/api/reviews/${reviewId}/replies`, { reply: 'Nice review' })).status, 404);

        // Admin lists exclude it; the Deleted view shows it.
        const adminList = await admin.get('/api/admin/reviews');
        assert.ok(!adminList.body.reviews.some((r) => r.id === reviewId));
        const deletedList = await admin.get('/api/admin/reviews?deleted=1');
        const deletedRow = deletedList.body.reviews.find((r) => r.id === reviewId);
        assert.ok(deletedRow, 'present in Deleted view');
        assert.ok(deletedRow.deleted_at);
        const teacherDetail = await admin.get(`/api/admin/teachers/${teacherId}`);
        assert.equal(teacherDetail.body.stats.total_reviews, 0);
        const adminStats = await admin.get('/api/admin/stats');
        assert.equal(adminStats.body.total_reviews, 0);
        assert.equal(adminStats.body.deleted_reviews, 1);

        // Replies under it are hidden from moderation too.
        const replies = await admin.get('/api/admin/replies?status=approved');
        assert.ok(!replies.body.replies.some((r) => r.review_id === reviewId));

        // It cannot be edited/approved/bulk-approved or deleted again.
        assert.equal((await admin.put(`/api/admin/reviews/${reviewId}`, { is_approved: true })).status, 404);
        const bulk = await admin.post('/api/admin/reviews/bulk', { ids: [reviewId], action: 'approve' });
        assert.equal(bulk.body.updated, 0);
        assert.equal((await admin.del(`/api/admin/reviews/${reviewId}`)).status, 404);
    });

    it('audit log keeps a content snapshot of the deleted review', async () => {
        const [log] = await dbQuery(
            "SELECT details FROM audit_logs WHERE action = 'DELETE_REVIEW' ORDER BY id DESC LIMIT 1"
        );
        const parsed = JSON.parse(log.details);
        assert.equal(parsed.soft_delete, true);
        assert.equal(parsed.review.review_id, reviewId);
        assert.equal(parsed.review.teacher_id, teacherId);
        assert.equal(parsed.review.user_name, 'Ali');
        assert.equal(parsed.review.comment, 'Strict but fair in every exam.');
        assert.equal(parsed.review.quality_rating, 4);
        assert.equal(parsed.review.attendance_rating, 2);
        assert.equal(parsed.review.grading_rating, 5);
    });

    it('restore requires admin + CSRF and brings the review back intact', async () => {
        const anon = createClient(server.baseUrl);
        await anon.primeCsrf();
        assert.equal((await anon.post(`/api/admin/reviews/${reviewId}/restore`, {})).status, 401);
        assert.equal((await admin.post(`/api/admin/reviews/${reviewId}/restore`, {}, { csrf: false })).status, 403);

        const res = await admin.post(`/api/admin/reviews/${reviewId}/restore`, {});
        assert.equal(res.status, 200);

        const [row] = await dbQuery('SELECT deleted_at FROM reviews WHERE id = ?', [reviewId]);
        assert.equal(row.deleted_at, null);

        const detail = await pub.get(`/api/teachers/${teacherId}`);
        assert.equal(detail.body.total_reviews, 1);
        assert.equal(detail.body.reviews[0].helpful_count, 1);
        assert.equal(detail.body.reviews[0].replies.length, 1, 'reply came back with it');
        assert.equal(detail.body.teacher.avg_quality, 4);

        const deletedList = await admin.get('/api/admin/reviews?deleted=1');
        assert.ok(!deletedList.body.reviews.some((r) => r.id === reviewId));
        const adminStats = await admin.get('/api/admin/stats');
        assert.equal(adminStats.body.deleted_reviews, 0);

        const [log] = await dbQuery(
            "SELECT details FROM audit_logs WHERE action = 'RESTORE_REVIEW' ORDER BY id DESC LIMIT 1"
        );
        assert.equal(JSON.parse(log.details).review.comment, 'Strict but fair in every exam.');

        // Restoring a live (or missing) review 404s.
        assert.equal((await admin.post(`/api/admin/reviews/${reviewId}/restore`, {})).status, 404);
        assert.equal((await admin.post('/api/admin/reviews/999999/restore', {})).status, 404);
    });

    it('Q&A moderation flags persist and surface in the admin list', async () => {
        const q = await pub.post('/api/questions', {
            teacher_id: teacherId,
            question: 'Can someone share notes? Call me on 0300 1234567'
        });
        assert.equal(q.status, 200);
        const [qRow] = await dbQuery('SELECT moderation_flag FROM questions WHERE id = ?', [q.body.question_id]);
        assert.equal(qRow.moderation_flag, 'contact-info');

        await admin.put(`/api/admin/questions/${q.body.question_id}`, { is_approved: true });
        const a = await pub.post(`/api/questions/${q.body.question_id}/answers`, {
            answer: 'Notes are at https://example.com/notes'
        });
        assert.equal(a.status, 200);
        const [aRow] = await dbQuery('SELECT moderation_flag FROM question_answers WHERE id = ?', [a.body.answer_id]);
        assert.equal(aRow.moderation_flag, 'contact-info');

        const list = await admin.get('/api/admin/questions');
        const question = list.body.questions.find((row) => row.id === q.body.question_id);
        assert.equal(question.moderation_flag, 'contact-info');
        assert.equal(question.answers[0].moderation_flag, 'contact-info');

        // A clean question carries no flag.
        const clean = await pub.post('/api/questions', {
            teacher_id: teacherId,
            question: 'Is attendance strict in this course?'
        });
        const [cleanRow] = await dbQuery('SELECT moderation_flag FROM questions WHERE id = ?', [clean.body.question_id]);
        assert.equal(cleanRow.moderation_flag, null);
    });
});
