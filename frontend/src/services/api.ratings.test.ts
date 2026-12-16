import { describe, it, expect, vi } from 'vitest';

const post = vi.hoisted(() => vi.fn().mockResolvedValue({ data: {} }));
vi.mock('axios', () => ({
    default: {
        create: () => ({
            post,
            get: vi.fn(),
            interceptors: {
                request: { use: vi.fn() },
                response: { use: vi.fn() },
            },
        }),
    },
}));

import { submitReview } from './api';

describe('submitReview ratings payload', () => {
    it('includes all star ratings when given', async () => {
        await submitReview({
            teacher_id: 937,
            comment: 'Clear lectures',
            quality_rating: 5,
            attendance_rating: 2,
            grading_rating: 5,
        });
        expect(post).toHaveBeenCalledWith('/reviews', expect.objectContaining({
            teacher_id: 937,
            quality_rating: 5,
            attendance_rating: 2,
            grading_rating: 5,
        }));
    });

    it('omits rating fields when not given', async () => {
        post.mockClear();
        await submitReview({ teacher_id: 937, comment: 'Clear lectures' });
        const payload = post.mock.calls[0][1];
        expect(payload).not.toHaveProperty('quality_rating');
        expect(payload).not.toHaveProperty('attendance_rating');
        expect(payload).not.toHaveProperty('grading_rating');
    });
});
