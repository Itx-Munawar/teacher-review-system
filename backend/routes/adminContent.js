// Admin moderation: teachers, reviews, questions and answers.

const express = require('express');
const db = require('../db');
const { body, validationResult } = require('express-validator');
const { csrfValidate } = require('../csrf');
const { sweepExistingReviews, sweepExistingQa, moderationFlagFor } = require('../contentFilter');
const state = require('../state');
const { clampInt } = require('../lib/validation');
const { verifyAdmin } = require('../lib/auth');
const { createAuditLog } = require('../lib/audit');
const { invalidateCache } = require('../lib/cache');
const { invalidateKnowledge } = require('../lib/chatKnowledge');
const { deleteTeacherSummary } = require('../lib/summaries');
const { parseStarRating, normalizeReviewRatings } = require('../lib/ratings');
const { notDeleted, deletedOnly, parentReviewNotDeleted, reviewAuditDetails } = require('../lib/softDelete');

// Any moderation write that changes what the AI may quote: drop the chat
// knowledge snapshot (rebuilt on next question; the answer cache key is a
// content hash, so saved answers quoting removed text are orphaned) and
// delete the affected teachers' saved summaries so a stale one is never
// served while regeneration waits on quota. Fire-and-forget: a failed
// cleanup must not fail the moderation action itself.
const invalidateTeacherAi = (teacherIds) => {
    invalidateKnowledge();
    const ids = [...new Set((teacherIds || []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];
    ids.forEach((id) => {
        deleteTeacherSummary(id).catch((err) => console.error('Could not delete teacher summary:', err.message));
    });
};
const { markMigration, REVIEW_SWEEP_MARKER, QA_SWEEP_MARKER } = require('../jobs/migrations');
const { isUsableTeacherImageUrl, canonicalDepartment, normalizeTeacherName } = require('../lib/content');

const router = express.Router();

router.post('/api/admin/teachers', verifyAdmin, csrfValidate, [
    body('name').isLength({ min: 2, max: 100 }).withMessage('Name must be 2-100 characters'),
    body('department').isLength({ min: 2, max: 100 }).withMessage('Department must be 2-100 characters'),
    body('image_url').optional().isURL().withMessage('Image URL must be a valid URL')
], async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });
    try {
        const { name, department, image_url } = req.body;
        const sanitizedName = normalizeTeacherName(name).slice(0, 100);
        if (sanitizedName.length < 2) return res.status(400).json({ error: 'Name must be 2-100 characters' });
        const sanitizedDept = await canonicalDepartment(department);
        if (sanitizedDept.length < 2) return res.status(400).json({ error: 'Department must be 2-100 characters' });
        const sanitizedImageUrl = image_url ? image_url.trim().slice(0, 500) : null;
        const [result] = await db.query('INSERT INTO teachers (name, department, image_url) VALUES (?, ?, ?)', [sanitizedName, sanitizedDept, sanitizedImageUrl]);
        await createAuditLog(req.admin.id, 'ADD_TEACHER', `Added teacher: ${sanitizedName}`, req.ip);
        invalidateCache('teachers');
        invalidateTeacherAi([]);
        res.json({ success: true, id: result.insertId, message: 'Teacher added successfully' });
    } catch (error) {
        console.error('Error adding teacher:', error);
        res.status(500).json({ error: 'Database error' });
    }
});

router.delete('/api/admin/teachers/:id', verifyAdmin, csrfValidate, async (req, res) => {
    const teacherId = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(teacherId) || teacherId < 1) {
        return res.status(400).json({ error: 'Invalid teacher ID' });
    }

    let connection;
    try {
        connection = await db.getConnection();
        await connection.beginTransaction();

        const [teachers] = await connection.query('SELECT name FROM teachers WHERE id = ?', [teacherId]);
        if (teachers.length === 0) {
            await connection.rollback();
            return res.status(404).json({ error: 'Teacher not found' });
        }

        // Q&A and review replies deliberately have no foreign key (the column
        // types differ across deployments), so they must be removed explicitly
        // or they linger as rows nothing can ever display or delete.
        if (state.reviewRepliesReady) {
            await connection.query(
                'DELETE rp FROM review_replies rp JOIN reviews r ON r.id = rp.review_id WHERE r.teacher_id = ?',
                [teacherId]
            );
        }
        if (state.reviewVotesReady) {
            await connection.query(
                'DELETE rv FROM review_votes rv JOIN reviews r ON r.id = rv.review_id WHERE r.teacher_id = ?',
                [teacherId]
            );
        }
        if (state.teacherSummariesReady) {
            await connection.query('DELETE FROM teacher_summaries WHERE teacher_id = ?', [teacherId]);
        }
        await connection.query('DELETE FROM reviews WHERE teacher_id = ?', [teacherId]);
        await connection.query(
            `DELETE qa FROM question_answers qa
             JOIN questions q ON q.id = qa.question_id
             WHERE q.teacher_id = ?`,
            [teacherId]
        );
        await connection.query('DELETE FROM questions WHERE teacher_id = ?', [teacherId]);
        await connection.query('DELETE FROM teachers WHERE id = ?', [teacherId]);

        await connection.commit();

        await createAuditLog(req.admin.id, 'DELETE_TEACHER', `Deleted teacher: ${teachers[0].name || teacherId}`, req.ip);
        invalidateCache('teachers');
        invalidateTeacherAi([teacherId]);
        res.json({ success: true, message: 'Teacher deleted successfully' });
    } catch (error) {
        if (connection) {
            try { await connection.rollback(); } catch (rollbackErr) { /* already gone */ }
        }
        console.error('Error deleting teacher:', error);
        res.status(500).json({ error: 'Database error' });
    } finally {
        if (connection) connection.release();
    }
});

// ========== GET TEACHER DETAILS (admin only) — full info + ALL reviews ==========
router.get('/api/admin/teachers/:id', verifyAdmin, async (req, res) => {
    try {
        const teacherId = Number.parseInt(req.params.id, 10);
        if (!Number.isInteger(teacherId) || teacherId < 1) {
            return res.status(400).json({ error: 'Invalid teacher ID' });
        }

        const [teachers] = await db.query('SELECT * FROM teachers WHERE id = ?', [teacherId]);
        if (teachers.length === 0) {
            return res.status(404).json({ error: 'Teacher not found' });
        }

        // ALL live reviews (approved + pending) — admins see everything
        // except soft-deleted rows, which live in the Deleted view.
        const [reviews] = await db.query(
            `SELECT r.*, t.name as teacher_name
             FROM reviews r
             JOIN teachers t ON r.teacher_id = t.id
             WHERE r.teacher_id = ? AND ${notDeleted('r')}
             ORDER BY (r.moderation_flag = 'sensitive') DESC, (r.moderation_flag = 'bias') DESC, r.created_at DESC`,
            [teacherId]
        );

        reviews.forEach(normalizeReviewRatings);
        const approved = reviews.filter(r => r.is_approved === 1).length;
        const pending = reviews.filter(r => r.is_approved === 0).length;

        // Q&A stats for this teacher
        let questionCount = 0;
        try {
            const [qRows] = await db.query(
                'SELECT COUNT(*) as total FROM questions WHERE teacher_id = ? AND is_approved = 1',
                [teacherId]
            );
            questionCount = qRows[0].total || 0;
        } catch (e) { /* table may not exist yet */ }

        res.json({
            teacher: teachers[0],
            reviews: reviews,
            stats: {
                total_reviews: reviews.length,
                approved_reviews: approved,
                pending_reviews: pending,
                questions: questionCount
            }
        });
    } catch (error) {
        console.error('Error fetching admin teacher details:', error);
        res.status(500).json({ error: 'Database error' });
    }
});

// ========== UPDATE TEACHER (admin only) ==========
router.put('/api/admin/teachers/:id', verifyAdmin, csrfValidate, [
    body('name').isLength({ min: 2, max: 100 }).withMessage('Name must be 2-100 characters'),
    body('department').isLength({ min: 2, max: 100 }).withMessage('Department must be 2-100 characters'),
    body('image_url').optional().isURL().withMessage('Image URL must be a valid URL')
], async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
        return res.status(400).json({ error: errors.array()[0].msg });
    }

    try {
        const teacherId = req.params.id;
        const { name, department, image_url } = req.body;
        const sanitizedName = normalizeTeacherName(name).slice(0, 100);
        if (sanitizedName.length < 2) return res.status(400).json({ error: 'Name must be 2-100 characters' });
        const sanitizedDept = await canonicalDepartment(department);
        if (sanitizedDept.length < 2) return res.status(400).json({ error: 'Department must be 2-100 characters' });
        const sanitizedImageUrl = image_url ? image_url.trim().slice(0, 500) : null;

        // Check if teacher exists
        const [existing] = await db.query('SELECT id FROM teachers WHERE id = ?', [teacherId]);
        if (existing.length === 0) {
            return res.status(404).json({ error: 'Teacher not found' });
        }

        await db.query(
            'UPDATE teachers SET name = ?, department = ?, image_url = ? WHERE id = ?',
            [sanitizedName, sanitizedDept, sanitizedImageUrl, teacherId]
        );

        await createAuditLog(req.admin.id, 'UPDATE_TEACHER', `Updated teacher: ${sanitizedName} (ID: ${teacherId})`, req.ip);

        invalidateCache('teachers');
        invalidateTeacherAi([teacherId]);
        res.json({
            success: true,
            message: 'Teacher updated successfully'
        });
    } catch (error) {
        console.error('Error updating teacher:', error);
        res.status(500).json({ error: 'Database error' });
    }
});

// POST /api/admin/clean-teacher-images – clear unusable teacher photo URLs.
// Some imported rows hold a bare directory URL with no filename, which renders
// as a broken image instead of the initials avatar. Pass ?dryRun=true to
// preview what would be cleared without changing anything.
router.post('/api/admin/clean-teacher-images', verifyAdmin, csrfValidate, async (req, res) => {
    try {
        const dryRun = String(req.query.dryRun) === 'true' || (req.body && req.body.dryRun === true);

        const [rows] = await db.query('SELECT id, image_url FROM teachers WHERE image_url IS NOT NULL');
        const unusable = rows.filter((row) => !isUsableTeacherImageUrl(row.image_url));

        const blank = unusable.filter((row) => !(row.image_url || '').trim()).length;
        const broken = unusable.length - blank;

        if (unusable.length === 0) {
            return res.json({
                success: true,
                cleaned: 0,
                broken: 0,
                blank: 0,
                message: 'No unusable image URLs found'
            });
        }

        if (dryRun) {
            return res.json({
                success: true,
                dryRun: true,
                wouldClean: unusable.length,
                broken,
                blank,
                sample: unusable.slice(0, 25).map((row) => ({ id: row.id, image_url: row.image_url }))
            });
        }

        const ids = unusable.map((row) => row.id);

        // Chunked + explicit placeholders so we never rely on driver-specific
        // array expansion for `IN (?)`.
        let updated = 0;
        const CHUNK = 500;
        for (let i = 0; i < ids.length; i += CHUNK) {
            const chunk = ids.slice(i, i + CHUNK);
            const placeholders = chunk.map(() => '?').join(',');
            const [result] = await db.query(
                `UPDATE teachers SET image_url = NULL WHERE id IN (${placeholders})`,
                chunk
            );
            updated += result.affectedRows || 0;
        }

        await createAuditLog(
            req.admin.id,
            'CLEAN_TEACHER_IMAGES',
            `Cleared ${ids.length} unusable image URLs (${broken} broken, ${blank} blank)`,
            req.ip
        );
        invalidateCache('teachers');

        res.json({
            success: true,
            cleaned: updated,
            broken,
            blank,
            message: `Cleared ${updated} unusable teacher photo URL${updated === 1 ? '' : 's'}`
        });
    } catch (error) {
        console.error('Error cleaning teacher image URLs:', error);
        res.status(500).json({ error: 'Database error' });
    }
});

router.get('/api/admin/reviews', verifyAdmin, async (req, res) => {
    try {
        const page = Math.max(parseInt(req.query.page) || 1, 1);
        const limit = Math.min(Math.max(parseInt(req.query.limit) || 50, 1), 100);
        const offset = (page - 1) * limit;

        // Optional moderation filters: ?pending=1 returns only unapproved
        // rows (used by the dashboard "pending" counter click-through);
        // ?deleted=1 is the Deleted view (soft-deleted rows, newest deletion
        // first) where a review can be restored. The default list never
        // shows soft-deleted rows. Pre-migration ?deleted=1 matches nothing.
        const pendingOnly = req.query.pending === '1' || req.query.pending === 'true';
        const deletedView = req.query.deleted === '1' || req.query.deleted === 'true';
        const conditions = [deletedView ? deletedOnly('r') : notDeleted('r')];
        if (pendingOnly) conditions.push('r.is_approved = 0');
        const whereClause = `WHERE ${conditions.join(' AND ')}`;
        const orderBy = deletedView && state.reviewDeletedAtReady
            ? 'r.deleted_at DESC, r.id DESC'
            : "(r.moderation_flag = 'sensitive') DESC, (r.moderation_flag = 'bias') DESC, r.created_at DESC";

        const [reviews] = await db.query(`
            SELECT r.*, t.name as teacher_name
            FROM reviews r
            JOIN teachers t ON r.teacher_id = t.id
            ${whereClause}
            ORDER BY ${orderBy}
            LIMIT ${limit} OFFSET ${offset}
        `);

        const [countResult] = await db.query(
            `SELECT COUNT(*) as total FROM reviews r ${whereClause}`
        );
        const total = countResult[0].total;
        reviews.forEach(normalizeReviewRatings);

        res.json({
            reviews: reviews,
            pagination: {
                page: page,
                limit: limit,
                total: total,
                totalPages: Math.ceil(total / limit)
            }
        });
    } catch (error) {
        console.error('Error fetching reviews:', error);
        res.status(500).json({ error: 'Database error' });
    }
});

// DELETE /api/admin/reviews/:id - soft-delete a review: stamp deleted_at so
// it disappears from every public/admin read path but can be restored from
// the Deleted view. Replies and helpful votes are kept (they are hidden via
// the parent and come back on restore). Before the deleted_at column exists
// (first seconds after deploy) this falls back to the old hard DELETE.
// Either way the audit log keeps a JSON snapshot of the review.
router.delete('/api/admin/reviews/:id', verifyAdmin, csrfValidate, async (req, res) => {
    try {
        const reviewId = Number.parseInt(req.params.id, 10);
        if (!Number.isInteger(reviewId) || reviewId < 1) {
            return res.status(400).json({ error: 'Invalid review ID' });
        }
        const [rows] = await db.query(
            `SELECT * FROM reviews WHERE id = ? AND ${notDeleted()}`,
            [reviewId]
        );
        if (rows.length === 0) return res.status(404).json({ error: 'Review not found' });
        const review = rows[0];

        if (state.reviewDeletedAtReady) {
            const [result] = await db.query(
                'UPDATE reviews SET deleted_at = NOW() WHERE id = ? AND deleted_at IS NULL',
                [reviewId]
            );
            if (result.affectedRows === 0) return res.status(404).json({ error: 'Review not found' });
        } else {
            if (state.reviewRepliesReady) {
                await db.query('DELETE FROM review_replies WHERE review_id = ?', [reviewId]);
            }
            if (state.reviewVotesReady) {
                await db.query('DELETE FROM review_votes WHERE review_id = ?', [reviewId]);
            }
            const [result] = await db.query('DELETE FROM reviews WHERE id = ?', [reviewId]);
            if (result.affectedRows === 0) return res.status(404).json({ error: 'Review not found' });
        }
        await createAuditLog(
            req.admin.id,
            'DELETE_REVIEW',
            reviewAuditDetails(review, { softDelete: state.reviewDeletedAtReady }),
            req.ip
        );
        // Without this the public review_count stays cached for up to 60s.
        invalidateCache('teachers');
        invalidateTeacherAi([review.teacher_id]);
        res.json({
            success: true,
            soft_deleted: state.reviewDeletedAtReady,
            message: state.reviewDeletedAtReady
                ? 'Review deleted - it can be restored from Deleted reviews'
                : 'Review deleted successfully'
        });
    } catch (error) {
        console.error('Error deleting review:', error);
        res.status(500).json({ error: 'Database error' });
    }
});

// POST /api/admin/reviews/:id/restore - undo a soft delete. The review
// returns exactly as it was (approval state, replies and helpful votes were
// never touched); the audit log keeps the same snapshot shape as delete.
router.post('/api/admin/reviews/:id/restore', verifyAdmin, csrfValidate, async (req, res) => {
    try {
        const reviewId = Number.parseInt(req.params.id, 10);
        if (!Number.isInteger(reviewId) || reviewId < 1) {
            return res.status(400).json({ error: 'Invalid review ID' });
        }
        if (!state.reviewDeletedAtReady) {
            return res.status(503).json({ error: 'Restore is not available yet. Please try again shortly.' });
        }
        const [rows] = await db.query(
            'SELECT * FROM reviews WHERE id = ? AND deleted_at IS NOT NULL',
            [reviewId]
        );
        if (rows.length === 0) return res.status(404).json({ error: 'Deleted review not found' });
        const review = rows[0];

        const [result] = await db.query(
            'UPDATE reviews SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL',
            [reviewId]
        );
        if (result.affectedRows === 0) return res.status(404).json({ error: 'Deleted review not found' });

        await createAuditLog(req.admin.id, 'RESTORE_REVIEW', reviewAuditDetails(review), req.ip);
        invalidateCache('teachers');
        invalidateTeacherAi([review.teacher_id]);
        res.json({ success: true, message: 'Review restored' });
    } catch (error) {
        console.error('Error restoring review:', error);
        res.status(500).json({ error: 'Database error' });
    }
});

// PUT /api/admin/reviews/:id - edit a review (admin only)
// Accepts optional is_approved field to toggle approval status.
// When is_approved is omitted, only comment/user_name are updated (existing behavior).
router.put('/api/admin/reviews/:id', verifyAdmin, csrfValidate, [
    body('comment').optional().isLength({ min: 3, max: 1000 }).withMessage('Comment must be 3-1000 characters'),
    body('user_name').optional().isLength({ max: 100 }).withMessage('Name too long'),
    body('is_approved').optional().isBoolean().withMessage('is_approved must be a boolean'),
    // Star ratings: absent = leave as-is, null = clear, integer 1-5 = set.
    body('quality_rating').custom((value) => parseStarRating(value).ok)
        .withMessage('Quality rating must be between 1 and 5'),
    body('attendance_rating').custom((value) => parseStarRating(value).ok)
        .withMessage('Attendance rating must be between 1 and 5'),
    body('grading_rating').custom((value) => parseStarRating(value).ok)
        .withMessage('Grading rating must be between 1 and 5')
], async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });
    try {
        const reviewId = req.params.id;
        const { comment, user_name, is_approved } = req.body;
        const sanitizedComment = comment ? comment.trim().slice(0, 1000) : undefined;
        const sanitizedName = user_name ? user_name.trim().slice(0, 100) : undefined;

        // Check if review exists (soft-deleted rows 404: restore first)
        const [existing] = await db.query(`SELECT id, teacher_id FROM reviews WHERE id = ? AND ${notDeleted()}`, [reviewId]);
        if (existing.length === 0) return res.status(404).json({ error: 'Review not found' });

        // Build the update query dynamically
        const updates = [];
        const updateVals = [];
        if (sanitizedComment !== undefined) {
            updates.push('comment = ?');
            updateVals.push(sanitizedComment);
        }
        if (sanitizedName !== undefined) {
            updates.push('user_name = ?');
            updateVals.push(sanitizedName);
        }
        if (is_approved !== undefined) {
            updates.push('is_approved = ?');
            // Coerce to 0/1 so the TINYINT column never depends on driver
            // boolean stringification.
            updateVals.push(is_approved ? 1 : 0);
        }
        const starEdits = ['quality_rating', 'attendance_rating', 'grading_rating']
            .filter((field) => req.body[field] !== undefined);
        if (starEdits.length > 0 && !state.starRatingsReady) {
            return res.status(503).json({ error: 'Star ratings are not available yet. Please try again shortly.' });
        }
        for (const field of starEdits) {
            updates.push(`${field} = ?`);
            updateVals.push(parseStarRating(req.body[field]).value);
        }

        if (updates.length === 0) {
            return res.status(400).json({ error: 'No fields to update' });
        }

        await db.query(`UPDATE reviews SET ${updates.join(', ')} WHERE id = ? AND ${notDeleted()}`, [...updateVals, reviewId]);
        await createAuditLog(req.admin.id, is_approved !== undefined ? is_approved ? 'APPROVE_REVIEW' : 'REJECT_REVIEW' : 'EDIT_REVIEW', `Review ID: ${reviewId} ${is_approved !== undefined ? is_approved ? 'approved' : 'rejected' : 'edited'}`, req.ip);
        // Approval changes review_count on the public list; drop the cached copy.
        invalidateCache('teachers');
        // Star ratings are not part of the AI summary signature or chat
        // knowledge, so a rating-only edit must not force regeneration.
        if (sanitizedComment !== undefined || sanitizedName !== undefined || is_approved !== undefined) {
            invalidateTeacherAi([existing[0].teacher_id]);
        }
        res.json({ success: true, message: is_approved !== undefined ? (is_approved ? 'Review approved' : 'Review rejected') : 'Review updated successfully' });
    } catch (error) {
        console.error('Error editing review:', error);
        res.status(500).json({ error: 'Database error' });
    }
});

// POST /api/admin/filter-reviews - run the NLP content filter over ALL
// existing reviews (?dryRun=true previews without changing anything).
// Flagged approved reviews are queued (is_approved = 0); nothing is ever
// auto-approved, so manually held reviews stay held.
router.post('/api/admin/filter-reviews', verifyAdmin, csrfValidate, async (req, res) => {
    try {
        const dryRun = String(req.query.dryRun) === 'true' || (req.body && req.body.dryRun === true);
        const result = await sweepExistingReviews(db, { dryRun, excludeDeleted: state.reviewDeletedAtReady });
        if (!dryRun) {
            if (result.toQueue > 0) {
                invalidateCache('teachers');
                // Queued reviews leave the AI corpus; their teachers are not
                // reported, so every saved summary is dropped (regenerated
                // on demand within the AI budget).
                invalidateKnowledge();
                if (state.teacherSummariesReady) {
                    await db.query('DELETE FROM teacher_summaries').catch((err) => console.error('Could not clear summaries after sweep:', err.message));
                }
            }
            // An explicit run also satisfies the one-time boot sweep - but only
            // once its marker is safely recorded.
            await markMigration(REVIEW_SWEEP_MARKER, JSON.stringify({ scanned: result.scanned, queued: result.toQueue }))
                .then(() => { state.reviewSweepDone = true; })
                .catch((markErr) => console.error('⚠️ Could not record sweep marker:', markErr.message));
            await createAuditLog(
                req.admin.id,
                'SWEEP_REVIEWS',
                // Same JSON shape as the startup sweep marker so
                // GET /api/admin/stats can parse either record.
                JSON.stringify({ scanned: result.scanned, queued: result.toQueue, alreadyQueued: result.alreadyQueued }),
                req.ip
            );
        }
        const { flaggedIds, ...summary } = result;
        res.json({
            success: true,
            ...summary,
            flaggedIdCount: flaggedIds.length,
            flaggedIds: flaggedIds.slice(0, 100)
        });
    } catch (error) {
        console.error('Error filtering existing reviews:', error);
        res.status(500).json({ error: 'Database error' });
    }
});

// POST /api/admin/filter-qa - run the NLP content filter over existing
// questions, answers and custom course suggestions (?dryRun=true to
// preview). Flagged approved rows are queued; nothing is auto-approved.
router.post('/api/admin/filter-qa', verifyAdmin, csrfValidate, async (req, res) => {
    try {
        const dryRun = String(req.query.dryRun) === 'true' || (req.body && req.body.dryRun === true);
        const result = await sweepExistingQa(db, { dryRun, persistModerationFlag: state.qaModerationColumnReady });
        if (!dryRun) {
            if (result.questions.toQueue > 0 || result.answers.toQueue > 0) invalidateKnowledge();
            await markMigration(QA_SWEEP_MARKER, JSON.stringify({ questions: result.questions.toQueue, answers: result.answers.toQueue }))
                .then(() => { state.qaSweepDone = true; })
                .catch((markErr) => console.error('⚠️ Could not record sweep marker:', markErr.message));
            await createAuditLog(
                req.admin.id,
                'SWEEP_QA',
                JSON.stringify({
                    questions: result.questions.toQueue,
                    answers: result.answers.toQueue,
                    courses: result.courses.toDemote
                }),
                req.ip
            );
        }
        res.json({ success: true, ...result });
    } catch (error) {
        console.error('Error filtering Q&A content:', error);
        res.status(500).json({ error: 'Database error' });
    }
});

// GET /api/admin/questions - list questions (admin only)
router.get('/api/admin/questions', verifyAdmin, async (req, res) => {
    try {
        const page = clampInt(req.query.page, 1, 1, 100000);
        const limit = clampInt(req.query.limit, 50, 1, 100);
        const offset = (page - 1) * limit;

        const flagOrder = state.qaModerationColumnReady
            ? "(q.moderation_flag = 'sensitive') DESC, (q.moderation_flag = 'bias') DESC, (q.moderation_flag IS NOT NULL) DESC, "
            : '';
        const [questions] = await db.query(`
            SELECT q.*, t.name as teacher_name,
                   (SELECT COUNT(*) FROM question_answers a WHERE a.question_id = q.id) as answer_count
            FROM questions q
            JOIN teachers t ON q.teacher_id = t.id
            ORDER BY ${flagOrder}q.created_at DESC
            LIMIT ${limit} OFFSET ${offset}
        `);

        const [countResult] = await db.query('SELECT COUNT(*) as total FROM questions');
        const total = countResult[0].total;

        // Attach answers (with approval state) so the admin Q&A tab can
        // moderate them inline.
        const questionIds = questions.map((q) => q.id);
        const answersByQuestion = {};
        if (questionIds.length > 0) {
            const placeholders = questionIds.map(() => '?').join(',');
            const [answers] = await db.query(
                `SELECT id, question_id, answer, is_approved, ${state.qaModerationColumnReady ? 'moderation_flag' : 'NULL AS moderation_flag'}, created_at FROM question_answers WHERE question_id IN (${placeholders}) ORDER BY created_at ASC`,
                questionIds
            );
            for (const answer of answers) {
                if (!answersByQuestion[answer.question_id]) answersByQuestion[answer.question_id] = [];
                answersByQuestion[answer.question_id].push(answer);
            }
        }
        questions.forEach((q) => { q.answers = answersByQuestion[q.id] || []; });

        res.json({
            questions: questions,
            pagination: {
                page: page,
                limit: limit,
                total: total,
                totalPages: Math.ceil(total / limit)
            }
        });
    } catch (error) {
        console.error('Error fetching questions:', error);
        res.status(500).json({ error: 'Database error' });
    }
});

// DELETE /api/admin/questions/:id - delete a question and its answers (admin only)
router.delete('/api/admin/questions/:id', verifyAdmin, csrfValidate, async (req, res) => {
    try {
        const questionId = req.params.id;
        const [owners] = await db.query('SELECT teacher_id FROM questions WHERE id = ?', [questionId]);
        await db.query('DELETE FROM question_answers WHERE question_id = ?', [questionId]);
        const [result] = await db.query('DELETE FROM questions WHERE id = ?', [questionId]);
        if (result.affectedRows === 0) return res.status(404).json({ error: 'Question not found' });
        await createAuditLog(req.admin.id, 'DELETE_QUESTION', `Deleted question ID: ${questionId}`, req.ip);
        invalidateTeacherAi(owners.map((r) => r.teacher_id));
        res.json({ success: true, message: 'Question deleted successfully' });
    } catch (error) {
        console.error('Error deleting question:', error);
        res.status(500).json({ error: 'Database error' });
    }
});

// PUT /api/admin/questions/:id - approve/reject (or edit) a question (admin only)
router.put('/api/admin/questions/:id', verifyAdmin, csrfValidate, [
    body('question').optional().isLength({ min: 3, max: 500 }).withMessage('Question must be 3-500 characters'),
    body('is_approved').optional().isBoolean().withMessage('is_approved must be a boolean')
], async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });
    try {
        const questionId = req.params.id;
        const { question, is_approved } = req.body;
        const sanitizedQuestion = question !== undefined ? String(question).trim().slice(0, 1000) : undefined;

        const [existing] = await db.query('SELECT id, teacher_id FROM questions WHERE id = ?', [questionId]);
        if (existing.length === 0) return res.status(404).json({ error: 'Question not found' });

        const updates = [];
        const updateVals = [];
        if (sanitizedQuestion !== undefined) {
            updates.push('question = ?');
            updateVals.push(sanitizedQuestion);
            if (state.qaModerationColumnReady) {
                updates.push('moderation_flag = ?');
                updateVals.push(moderationFlagFor(sanitizedQuestion));
            }
        }
        if (is_approved !== undefined) {
            updates.push('is_approved = ?');
            updateVals.push(is_approved ? 1 : 0);
        }
        if (updates.length === 0) return res.status(400).json({ error: 'No fields to update' });

        await db.query(`UPDATE questions SET ${updates.join(', ')} WHERE id = ?`, [...updateVals, questionId]);
        const action = is_approved === undefined ? 'EDIT_QUESTION' : (is_approved ? 'APPROVE_QUESTION' : 'REJECT_QUESTION');
        await createAuditLog(req.admin.id, action, `Question ID: ${questionId}`, req.ip);
        invalidateTeacherAi([existing[0].teacher_id]);
        res.json({
            success: true,
            message: is_approved === undefined ? 'Question updated' : (is_approved ? 'Question approved' : 'Question rejected')
        });
    } catch (error) {
        console.error('Error updating question:', error);
        res.status(500).json({ error: 'Database error' });
    }
});

// PUT /api/admin/answers/:id - approve/reject (or edit) an answer (admin only)
router.put('/api/admin/answers/:id', verifyAdmin, csrfValidate, [
    body('answer').optional().isLength({ min: 1, max: 500 }).withMessage('Answer must be 1-500 characters'),
    body('is_approved').optional().isBoolean().withMessage('is_approved must be a boolean')
], async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });
    try {
        const answerId = req.params.id;
        const { answer, is_approved } = req.body;
        const sanitizedAnswer = answer !== undefined ? String(answer).trim().slice(0, 1000) : undefined;

        const [existing] = await db.query('SELECT a.id, q.teacher_id FROM question_answers a JOIN questions q ON q.id = a.question_id WHERE a.id = ?', [answerId]);
        if (existing.length === 0) return res.status(404).json({ error: 'Answer not found' });

        const updates = [];
        const updateVals = [];
        if (sanitizedAnswer !== undefined) {
            updates.push('answer = ?');
            updateVals.push(sanitizedAnswer);
            if (state.qaModerationColumnReady) {
                updates.push('moderation_flag = ?');
                updateVals.push(moderationFlagFor(sanitizedAnswer));
            }
        }
        if (is_approved !== undefined) {
            updates.push('is_approved = ?');
            updateVals.push(is_approved ? 1 : 0);
        }
        if (updates.length === 0) return res.status(400).json({ error: 'No fields to update' });

        await db.query(`UPDATE question_answers SET ${updates.join(', ')} WHERE id = ?`, [...updateVals, answerId]);
        const action = is_approved === undefined ? 'EDIT_ANSWER' : (is_approved ? 'APPROVE_ANSWER' : 'REJECT_ANSWER');
        await createAuditLog(req.admin.id, action, `Answer ID: ${answerId}`, req.ip);
        invalidateTeacherAi([existing[0].teacher_id]);
        res.json({
            success: true,
            message: is_approved === undefined ? 'Answer updated' : (is_approved ? 'Answer approved' : 'Answer rejected')
        });
    } catch (error) {
        console.error('Error updating answer:', error);
        res.status(500).json({ error: 'Database error' });
    }
});

// DELETE /api/admin/answers/:id - remove an answer permanently (admin only)
router.delete('/api/admin/answers/:id', verifyAdmin, csrfValidate, async (req, res) => {
    try {
        const answerId = Number.parseInt(req.params.id, 10);
        if (!Number.isInteger(answerId) || answerId < 1) {
            return res.status(400).json({ error: 'Invalid answer ID' });
        }
        const [owners] = await db.query('SELECT q.teacher_id FROM question_answers a JOIN questions q ON q.id = a.question_id WHERE a.id = ?', [answerId]);
        const [result] = await db.query('DELETE FROM question_answers WHERE id = ?', [answerId]);
        if (result.affectedRows === 0) return res.status(404).json({ error: 'Answer not found' });

        await createAuditLog(req.admin.id, 'DELETE_ANSWER', `Deleted answer ID: ${answerId}`, req.ip);
        invalidateTeacherAi(owners.map((r) => r.teacher_id));
        res.json({ success: true, message: 'Answer deleted successfully' });
    } catch (error) {
        console.error('Error deleting answer:', error);
        res.status(500).json({ error: 'Database error' });
    }
});

// ========== REVIEW REPLIES (admin) ==========
// GET /api/admin/replies?status=pending|approved|all&page=&limit=
// Each row carries the parent review and teacher so a moderator can judge
// the reply in context without opening the profile.
router.get('/api/admin/replies', verifyAdmin, async (req, res) => {
    if (!state.reviewRepliesReady) {
        return res.json({ replies: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 1 } });
    }
    try {
        const page = clampInt(req.query.page, 1, 1, 100000);
        const limit = clampInt(req.query.limit, 20, 1, 100);
        const offset = (page - 1) * limit;
        const status = ['pending', 'approved', 'all'].includes(req.query.status) ? req.query.status : 'pending';
        const statusWhere = status === 'pending' ? 'rp.is_approved = 0'
            : status === 'approved' ? 'rp.is_approved = 1' : '1=1';
        // Replies under a soft-deleted review are hidden with it (and come
        // back on restore); orphan replies stay visible as before.
        const where = `WHERE ${statusWhere} AND ${parentReviewNotDeleted('rp')}`;

        const [replies] = await db.query(
            `SELECT rp.id, rp.review_id, rp.reply, rp.user_name, rp.is_approved, rp.moderation_flag, rp.created_at,
                    r.comment AS review_comment, r.user_name AS review_user_name, r.is_approved AS review_is_approved,
                    t.id AS teacher_id, t.name AS teacher_name
             FROM review_replies rp
             LEFT JOIN reviews r ON r.id = rp.review_id
             LEFT JOIN teachers t ON t.id = r.teacher_id
             ${where}
             ORDER BY rp.created_at DESC, rp.id DESC
             LIMIT ? OFFSET ?`,
            [limit, offset]
        );
        const [countRows] = await db.query(`SELECT COUNT(*) AS total FROM review_replies rp ${where}`);
        const total = countRows[0].total || 0;
        res.json({ replies, pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } });
    } catch (error) {
        console.error('Error fetching replies:', error);
        res.status(500).json({ error: 'Database error' });
    }
});

// PUT /api/admin/replies/:id - edit the text/name and/or approve or hide a reply
router.put('/api/admin/replies/:id', verifyAdmin, csrfValidate, [
    body('reply').optional()
        .isString().withMessage('Reply must be text')
        .bail()
        .customSanitizer((value) => value.trim())
        .isLength({ min: 1, max: 500 }).withMessage('Reply must be 1-500 characters'),
    body('user_name').optional({ nullable: true })
        .isString().withMessage('Name must be text')
        .bail()
        .isLength({ max: 100 }).withMessage('Name too long'),
    body('is_approved').optional().isBoolean().withMessage('is_approved must be a boolean')
], async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });
    if (!state.reviewRepliesReady) return res.status(503).json({ error: 'Replies are not available yet' });
    try {
        const replyId = Number.parseInt(req.params.id, 10);
        if (!Number.isInteger(replyId) || replyId < 1) return res.status(400).json({ error: 'Invalid reply ID' });
        const { reply, user_name, is_approved } = req.body;

        const updates = [];
        const values = [];
        if (reply !== undefined) {
            updates.push('reply = ?');
            values.push(String(reply).trim().slice(0, 500));
        }
        if (user_name !== undefined) {
            // A blank name falls back to Anonymous, matching new submissions.
            updates.push('user_name = ?');
            values.push(String(user_name || '').trim().slice(0, 100) || 'Anonymous');
        }
        if (is_approved !== undefined) {
            updates.push('is_approved = ?');
            values.push(is_approved === true || is_approved === 'true' || is_approved === 1 || is_approved === '1' ? 1 : 0);
        }
        if (updates.length === 0) return res.status(400).json({ error: 'No fields to update' });

        const [result] = await db.query(
            `UPDATE review_replies rp SET ${updates.map((u) => `rp.${u}`).join(', ')} WHERE rp.id = ? AND ${parentReviewNotDeleted('rp')}`,
            [...values, replyId]
        );
        if (result.affectedRows === 0) return res.status(404).json({ error: 'Reply not found' });

        const approved = is_approved === undefined ? undefined : values[values.length - 1] === 1;
        const action = approved === undefined ? 'EDIT_REPLY' : (approved ? 'APPROVE_REPLY' : 'REJECT_REPLY');
        await createAuditLog(req.admin.id, action, `Reply ID: ${replyId}`, req.ip);
        invalidateCache('teachers');
        res.json({
            success: true,
            message: approved === undefined ? 'Reply updated' : (approved ? 'Reply approved' : 'Reply hidden')
        });
    } catch (error) {
        console.error('Error updating reply:', error);
        res.status(500).json({ error: 'Database error' });
    }
});

// POST /api/admin/replies/bulk - approve, hide or delete many replies at once
router.post('/api/admin/replies/bulk', verifyAdmin, csrfValidate, [
    body('ids').isArray({ min: 1, max: 200 }).withMessage('ids must be a non-empty array (max 200)'),
    body('ids.*').isInt({ min: 1 }).withMessage('ids must be positive integers'),
    body('action').isIn(['approve', 'hide', 'delete']).withMessage("action must be 'approve', 'hide' or 'delete'")
], async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });
    if (!state.reviewRepliesReady) return res.status(503).json({ error: 'Replies are not available yet' });
    try {
        const ids = [...new Set(req.body.ids.map((id) => Number.parseInt(id, 10)))];
        const placeholders = ids.map(() => '?').join(',');
        const { action } = req.body;
        const [result] = action === 'delete'
            ? await db.query(`DELETE rp FROM review_replies rp WHERE rp.id IN (${placeholders}) AND ${parentReviewNotDeleted('rp')}`, ids)
            : await db.query(`UPDATE review_replies rp SET rp.is_approved = ? WHERE rp.id IN (${placeholders}) AND ${parentReviewNotDeleted('rp')}`, [action === 'approve' ? 1 : 0, ...ids]);
        const auditAction = { approve: 'BULK_APPROVE_REPLIES', hide: 'BULK_HIDE_REPLIES', delete: 'BULK_DELETE_REPLIES' }[action];
        await createAuditLog(req.admin.id, auditAction, `Replies: ${ids.join(', ')}`.slice(0, 1000), req.ip);
        invalidateCache('teachers');
        res.json({ success: true, affected: result.affectedRows, message: `${result.affectedRows} repl${result.affectedRows === 1 ? 'y' : 'ies'} ${action === 'delete' ? 'deleted' : action === 'approve' ? 'approved' : 'hidden'}` });
    } catch (error) {
        console.error('Error in bulk reply action:', error);
        res.status(500).json({ error: 'Database error' });
    }
});

// DELETE /api/admin/replies/:id - remove a reply permanently
router.delete('/api/admin/replies/:id', verifyAdmin, csrfValidate, async (req, res) => {
    if (!state.reviewRepliesReady) return res.status(503).json({ error: 'Replies are not available yet' });
    try {
        const replyId = Number.parseInt(req.params.id, 10);
        if (!Number.isInteger(replyId) || replyId < 1) return res.status(400).json({ error: 'Invalid reply ID' });
        const [result] = await db.query(
            `DELETE rp FROM review_replies rp WHERE rp.id = ? AND ${parentReviewNotDeleted('rp')}`,
            [replyId]
        );
        if (result.affectedRows === 0) return res.status(404).json({ error: 'Reply not found' });
        await createAuditLog(req.admin.id, 'DELETE_REPLY', `Deleted reply ID: ${replyId}`, req.ip);
        invalidateCache('teachers');
        res.json({ success: true, message: 'Reply deleted' });
    } catch (error) {
        console.error('Error deleting reply:', error);
        res.status(500).json({ error: 'Database error' });
    }
});

// POST /api/admin/reviews/bulk - approve or reject many reviews at once
router.post('/api/admin/reviews/bulk', verifyAdmin, csrfValidate, [
    body('ids').isArray({ min: 1, max: 500 }).withMessage('ids must be a non-empty array'),
    body('action').isIn(['approve', 'reject']).withMessage("action must be 'approve' or 'reject'")
], async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });
    try {
        const { ids, action } = req.body;
        const cleanIds = [...new Set(ids.map((id) => parseInt(id, 10)).filter((id) => id > 0))];
        if (cleanIds.length === 0) return res.status(400).json({ error: 'No valid review ids' });

        const placeholders = cleanIds.map(() => '?').join(',');
        const [owners] = await db.query(`SELECT DISTINCT teacher_id FROM reviews WHERE id IN (${placeholders}) AND ${notDeleted()}`, cleanIds);
        const approved = action === 'approve' ? 1 : 0;
        const [result] = await db.query(
            `UPDATE reviews SET is_approved = ? WHERE id IN (${placeholders}) AND ${notDeleted()}`,
            [approved, ...cleanIds]
        );
        await createAuditLog(
            req.admin.id,
            action === 'approve' ? 'BULK_APPROVE_REVIEWS' : 'BULK_REJECT_REVIEWS',
            `${result.affectedRows} review(s) set to ${approved}`,
            req.ip
        );
        invalidateCache('teachers');
        invalidateTeacherAi(owners.map((r) => r.teacher_id));
        res.json({ success: true, updated: result.affectedRows });
    } catch (error) {
        console.error('Error in bulk review update:', error);
        res.status(500).json({ error: 'Database error' });
    }
});

module.exports = router;
