import React, { useEffect, useMemo, useRef, useState } from 'react';
import Icon from './Icon';
import SearchableDropdown from './SearchableDropdown';
import ReviewTopicChips from './ReviewTopicChips';
import { StarRatingInput } from './StarRating';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { getApprovedCustomCourses, suggestCustomCourse } from '../services/api';
import type { TeacherDetail } from '../types';

// All UMT course titles sorted alphabetically
const UMT_COURSES = [
    'Accounting',
    'Advanced Artificial Intelligence',
    'Advanced Computer Vision',
    'Advanced Database Management Systems',
    'Advanced Software System Architecture',
    'Advanced Web Technologies',
    'Agent Based Modeling',
    'Algebra and Trigonometry',
    'Analysis of Algorithms',
    'Application of Information & Communication Technologies',
    'Applied Physics',
    'Artificial Intelligence',
    'Artificial Neural Networks & Deep Learning',
    'Big Data Analytics',
    'Blockchain Technology and Application',
    'Calculus and Analytic Geometry',
    'Chemistry',
    'Civics and Community Engagement',
    'Compiler Construction',
    'Computer Networks',
    'Computer Organization & Assembly Language',
    'Computer Vision',
    'Cryptography',
    'Database Systems',
    'Data Communications',
    'Data Mining',
    'Data Science Technologies',
    'Data Structures',
    'Deep Learning & Neural Networks',
    'Differential Equations',
    'Digital Image Processing',
    'Digital Logic Design',
    'Discrete Structures',
    'Distributed Database System',
    'Embedded Systems',
    'English',
    'Entrepreneurship',
    'Environmental Science',
    'Expository Writing',
    'Final Year Project – I',
    'Final Year Project – II',
    'Food Science and Technology',
    'Functional English',
    'Fuzzy Systems',
    'Games Design and Development',
    'Hardware Security',
    'Human Computer Interaction',
    'Ideology and Constitution of Pakistan',
    'Information Security',
    'Innovation and Entrepreneurship',
    'Internet of Things',
    'Introduction to Robotics',
    'Introduction to Statistics',
    'Islamic Thought and Perspective',
    'Knowledge Representation & Reasoning',
    'Linear Algebra',
    'Machine Learning',
    'Malware Analysis',
    'Managerial Accounting',
    'Marketing Management',
    'Mobile Application Development',
    'Multivariable Calculus',
    'Natural Language Processing',
    'Network Security',
    'Numerical Analysis',
    'Object Oriented Programming',
    'Operating Systems',
    'Open-Source Software Development',
    'Operations Research',
    'Parallel & Distributed Computing',
    'Penetration Testing',
    'Philosophy',
    'Physics',
    'Probability & Statistics',
    'Professional Practices',
    'Programming for AI',
    'Programming Fundamentals',
    'Reinforcement Learning',
    'Research Methods',
    'Site Reliability Engineering',
    'Software Construction and Development',
    'Software Engineering',
    'Software Project Management',
    'Speech Processing',
    'Strategic Management',
    'Supply Chain Management',
    'Technical & Business Writing',
    'Textile Design',
    'Theory of Automata',
    'Topics in AI',
    'Web Technologies',
    'Wireless and Mobile Security',
].sort((a, b) => a.localeCompare(b));

interface ReviewFormModalProps {
    selectedTeacher: TeacherDetail;
    reviewComment: string;
    setReviewComment: (v: string) => void;
    reviewUserName: string;
    setReviewUserName: (v: string) => void;
    reviewCourses: string[];
    setReviewCourses: (v: string[]) => void;
    qualityRating: number | null;
    setQualityRating: (v: number | null) => void;
    attendanceRating: number | null;
    setAttendanceRating: (v: number | null) => void;
    gradingRating: number | null;
    setGradingRating: (v: number | null) => void;
    reviewError: string;
    submitting: boolean;
    onSubmit: (e: React.FormEvent) => void;
    onClose: () => void;
}

const ReviewFormModal: React.FC<ReviewFormModalProps> = ({
    selectedTeacher,
    reviewComment,
    setReviewComment,
    reviewUserName,
    setReviewUserName,
    reviewCourses,
    setReviewCourses,
    qualityRating,
    setQualityRating,
    attendanceRating,
    setAttendanceRating,
    gradingRating,
    setGradingRating,
    reviewError,
    submitting,
    onSubmit,
    onClose,
}) => {
    const commentRef = useRef<HTMLTextAreaElement>(null);
    const courseTriggerRef = useRef<HTMLButtonElement>(null);
    const courseBackRef = useRef<HTMLButtonElement>(null);

    // Approved community-added courses, merged into the built-in list
    const [customCourses, setCustomCourses] = useState<string[]>([]);
    useEffect(() => {
        let cancelled = false;
        getApprovedCustomCourses()
            .then(res => {
                if (!cancelled) setCustomCourses(res.data?.courses || []);
            })
            .catch(() => {
                // Silent failure – built-in list still works
            });
        return () => { cancelled = true; };
    }, []);

    const allCourses = useMemo(
        () => Array.from(new Set([...UMT_COURSES, ...customCourses])).sort((a, b) => a.localeCompare(b)),
        [customCourses]
    );

    // Auto-suggest newly added custom courses for admin approval (fire & forget)
    const suggestedRef = useRef<Set<string>>(new Set());

    // Mobile: tapping the courses field opens a dedicated full-screen picker page
    const [coursePageOpen, setCoursePageOpen] = useState(false);

    const openCoursePage = () => {
        setCoursePageOpen(true);
    };
    const closeCoursePage = () => {
        setCoursePageOpen(false);
    };

    // Focus trap + Escape: Escape closes the course picker first, then the sheet.
    const trapRef = useFocusTrap(true, () => {
        if (coursePageOpen) closeCoursePage();
        else onClose();
    });

    // Move focus into the course picker when it opens, and back to the field
    // that opened it when it closes (both are the same sheet, so the trap
    // above keeps focus inside either way).
    const coursePageWasOpen = useRef(false);
    useEffect(() => {
        if (coursePageOpen) {
            coursePageWasOpen.current = true;
            courseBackRef.current?.focus();
        } else if (coursePageWasOpen.current) {
            coursePageWasOpen.current = false;
            courseTriggerRef.current?.focus();
        }
    }, [coursePageOpen]);
    const handleCoursesChange = (next: string[]) => {
        const known = new Set(allCourses.map(c => c.toLowerCase()));
        next.forEach(course => {
            const key = course.trim().toLowerCase();
            if (key && !known.has(key) && !suggestedRef.current.has(key)) {
                suggestedRef.current.add(key);
                suggestCustomCourse(course.trim()).catch(() => {
                    suggestedRef.current.delete(key); // allow retry on next attempt
                });
            }
        });
        setReviewCourses(next);
    };


    // Draft safety: form state lives in App, so closing never loses text;
    // an accidental overlay tap with a draft in progress does not close.
    const hasDraft = reviewComment.trim().length > 0 || qualityRating !== null || attendanceRating !== null || gradingRating !== null;

    return (
        <div className="modal-overlay" onClick={() => { if (!hasDraft) onClose(); }} role="presentation">
            <div
                ref={trapRef}
                className="modal-content review-sheet"
                tabIndex={-1}
                onClick={(e) => e.stopPropagation()}
                role="dialog"
                aria-modal="true"
                aria-labelledby={coursePageOpen ? undefined : 'review-modal-title'}
                aria-label={coursePageOpen ? `Select courses for your review of ${selectedTeacher.name}` : undefined}
            >
                {!coursePageOpen && (
                    <h2 className="review-form-title" id="review-modal-title">
                        <Icon name="edit" size={20} /> Write a review for {selectedTeacher.name}
                    </h2>
                )}
                {reviewError && (
                    <div className="error-message" role="alert" aria-live="assertive">
                        {reviewError}
                    </div>
                )}
                {coursePageOpen ? (
                    <div className="course-picker-page" role="group" aria-label="Select courses">
                        <div className="course-picker-header">
                            <button
                                ref={courseBackRef}
                                type="button"
                                className="course-picker-back"
                                onClick={closeCoursePage}
                                aria-label="Back to review form"
                            >
                                ‹ Back
                            </button>
                            <span className="course-picker-title">Select courses</span>
                            {reviewCourses.length > 0 && (
                                <span className="course-picker-count">{reviewCourses.length}</span>
                            )}
                        </div>
                        <SearchableDropdown
                            label="Courses"
                            id="review-courses-page"
                            value={reviewCourses}
                            onChange={handleCoursesChange}
                            options={allCourses}
                            variant="page"
                            onDone={closeCoursePage}
                        />
                    </div>
                ) : (
                <form className="review-form" onSubmit={onSubmit} aria-labelledby="review-modal-title">
                    <div className="review-form-body">
                    <p className="review-form-intro">Takes about a minute. Anonymous by default.</p>
                    <p className="review-form-moderation">Every review is read by a moderator before it appears.</p>
                    <section className="form-section" aria-label="Step 1: rate this teacher">
                        <div className="form-section-head">
                            <span className="form-section-num">1</span>
                            <h3 className="form-section-title">Rate this teacher</h3>
                            <span className="form-section-hint">optional, but helpful</span>
                        </div>
                        <StarRatingInput
                            label="Teaching quality"
                            name="quality-rating"
                            value={qualityRating}
                            onChange={setQualityRating}
                            words={['Poor', 'Below average', 'Average', 'Good', 'Excellent']}
                        />
                        <StarRatingInput
                            label="Attendance"
                            name="attendance-rating"
                            value={attendanceRating}
                            onChange={setAttendanceRating}
                            words={['Very strict', 'Strict', 'Moderate', 'Flexible', 'Very flexible']}
                        />
                        <StarRatingInput
                            label="Grading"
                            name="grading-rating"
                            value={gradingRating}
                            onChange={setGradingRating}
                            words={['Very harsh', 'Harsh', 'Fair', 'Generous', 'Very generous']}
                        />
                    </section>

                    <section className="form-section" aria-label="Step 2: courses">
                        <div className="form-section-head">
                            <span className="form-section-num">2</span>
                            <h3 className="form-section-title">Courses</h3>
                        </div>
                        {/* Both variants are rendered; CSS picks per breakpoint
                            (same 768px query as the sheet styles, so JS state and
                            styling can never disagree). */}
                        <button
                            ref={courseTriggerRef}
                            type="button"
                            className="course-field-link course-mobile-trigger"
                            onClick={openCoursePage}
                            aria-haspopup="dialog"
                            aria-expanded={coursePageOpen}
                            aria-label={`Courses: ${reviewCourses.length === 0 ? 'none selected, tap to choose' : reviewCourses.join(', ')}`}
                        >
                            <span className={`course-field-link-text ${reviewCourses.length === 0 ? 'placeholder' : ''}`}>
                                {reviewCourses.length === 0
                                    ? 'Tap to choose courses...'
                                    : reviewCourses.join(', ')}
                            </span>
                            <span className="course-field-link-arrow" aria-hidden="true">›</span>
                        </button>
                        <div className="course-desktop-dropdown">
                            <SearchableDropdown
                                label="Select courses"
                                id="review-courses"
                                value={reviewCourses}
                                onChange={handleCoursesChange}
                                options={allCourses}
                                placeholder="Search or scroll to select courses..."
                                required={false}
                            />
                        </div>
                    </section>

                    <section className="form-section" aria-label="Step 3: your review">
                        <div className="form-section-head">
                            <span className="form-section-num">3</span>
                            <h3 className="form-section-title">Your review</h3>
                            <span className="form-section-hint">required</span>
                        </div>
                        <textarea
                            ref={commentRef}
                            id="review-comment"
                            rows={4}
                            value={reviewComment}
                            onChange={(e) => setReviewComment(e.target.value)}
                            placeholder="One or two lines is enough: how were the lectures, grading and workload?"
                            required
                            minLength={5}
                            maxLength={1000}
                            aria-required="true"
                            aria-label="Your review"
                            aria-describedby="review-comment-help"
                        />
                        <ReviewTopicChips
                            value={reviewComment}
                            maxLength={1000}
                            onChange={setReviewComment}
                            textareaRef={commentRef}
                        />
                        <div className="review-form-meta" id="review-comment-help">
                            <span className="review-char-count">
                                {reviewComment.trim().length < 5
                                    ? `${5 - reviewComment.trim().length} more character${5 - reviewComment.trim().length === 1 ? '' : 's'} needed`
                                    : `${reviewComment.length}/1000`}
                            </span>
                        </div>
                        <p className="review-form-disclaimer">
                            A moderator reads every review before it appears. Write about the
                            class, not the person. Reviews are student opinions and are not
                            verified by the university.
                        </p>
                    </section>

                    <section className="form-section" aria-label="Your name (optional)">
                        <div className="form-section-head">
                            <h3 className="form-section-title">Your name</h3>
                            <span className="form-section-hint">optional</span>
                        </div>
                        <input
                            id="review-user-name"
                            type="text"
                            value={reviewUserName}
                            onChange={(e) => setReviewUserName(e.target.value)}
                            placeholder="Leave blank to stay anonymous"
                            aria-label="Your name (optional)"
                            autoComplete="name"
                        />
                    </section>

                    </div>

                    {/* Kept outside the scrolling field body so Cancel/Submit stay
                        on screen on short laptops and above the mobile keyboard.
                        The row is still non-floating and always in the form flow. */}
                    <div className="form-buttons" role="group" aria-label="Review form actions">
                        <button type="button" onClick={onClose} className="btn-cancel">
                            Cancel
                        </button>
                        <button type="submit" disabled={submitting} className="btn-submit" aria-busy={submitting}>
                            {submitting ? (
                                <>
                                    <span className="spinner-small" aria-hidden="true"></span>
                                    <span>Submitting...</span>
                                </>
                            ) : (
                                'Submit for review'
                            )}
                        </button>
                    </div>
                </form>
                )}
            </div>
        </div>
    );
};

export default ReviewFormModal;
