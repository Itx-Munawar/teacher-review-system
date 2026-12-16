import React, { useState, useEffect, useCallback } from 'react';
import { getTeacherQuestions, submitQuestion, submitAnswer, Question } from '../services/api';
import Icon from './Icon';
import EmptyState from './EmptyState';
import { formatDate } from '../utils/dates';

interface QASectionProps {
    teacherId: number;
    teacherName: string;
}

const QASection: React.FC<QASectionProps> = ({ teacherId, teacherName }) => {
    const [questions, setQuestions] = useState<Question[]>([]);
    const [loading, setLoading] = useState(true);
    const [showAskForm, setShowAskForm] = useState(false);
    const [questionText, setQuestionText] = useState('');
    const [answerTexts, setAnswerTexts] = useState<Record<number, string>>({});
    const [openAnswerForms, setOpenAnswerForms] = useState<Record<number, boolean>>({});
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState('');
    // Load failure is distinct from "no questions yet" (and from form errors).
    const [loadError, setLoadError] = useState('');
    const [success, setSuccess] = useState('');

    const loadQuestions = useCallback(() => {
        setLoading(true);
        getTeacherQuestions(teacherId).then((res) => {
            setQuestions(res.data || []);
            setLoadError('');
        }).catch(() => {
            // Keep any questions already on screen; never fake an empty list.
            setLoadError('Questions could not load. Check your connection and try again.');
        }).finally(() => setLoading(false));
    }, [teacherId]);

    useEffect(() => {
        loadQuestions();
    }, [loadQuestions]);

    const handleAsk = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!questionText.trim()) return;
        setSubmitting(true);
        setError('');
        setSuccess('');
        try {
            const res = await submitQuestion({ teacher_id: teacherId, question: questionText.trim() });
            setQuestionText('');
            setShowAskForm(false);
            setSuccess(res.data?.pending
                ? 'Question received - it will be posted once approved.'
                : 'Question posted! Other students can now answer it.');
            loadQuestions();
        } catch (err) {
            const axiosErr = err as { response?: { data?: { error?: string } } };
            setError(axiosErr.response?.data?.error || 'Failed to post question');
        } finally {
            setSubmitting(false);
        }
    };

    const handleAnswer = async (questionId: number) => {
        const answer = (answerTexts[questionId] || '').trim();
        if (!answer) return;
        setSubmitting(true);
        setError('');
        setSuccess('');
        try {
            const res = await submitAnswer(questionId, answer);
            setAnswerTexts(prev => ({ ...prev, [questionId]: '' }));
            setOpenAnswerForms(prev => ({ ...prev, [questionId]: false }));
            setSuccess(res.data?.pending
                ? 'Answer received - it will be posted once approved.'
                : 'Answer posted!');
            loadQuestions();
        } catch (err) {
            const axiosErr = err as { response?: { data?: { error?: string } } };
            setError(axiosErr.response?.data?.error || 'Failed to post answer');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="qa-section">
            <div className="qa-header">
                <h3>
                    <Icon name="message-square" size={20} className="qa-header-icon" />
                    <span>Ask about {teacherName}</span>
                </h3>
                {!showAskForm ? (
                    <button type="button" onClick={() => setShowAskForm(true)} className="btn-write-review qa-ask-btn">
                        <Icon name="plus" size={16} />
                        <span>Ask a question</span>
                    </button>
                ) : (
                    <button type="button" onClick={() => setShowAskForm(false)} className="btn-cancel qa-ask-btn">
                        Cancel
                    </button>
                )}
            </div>

            {error && <div className="error-message">{error}</div>}
            {success && <div className="success-message" role="status">{success}</div>}

            {showAskForm && (
                <form onSubmit={handleAsk} className="review-form-container qa-form">
                    <section className="form-section" aria-label="Your question">
                        <div className="form-section-head">
                            <span className="form-section-num">1</span>
                            <h4 className="form-section-title">Your question</h4>
                            <span className="form-section-hint">required</span>
                        </div>
                        <textarea
                            rows={3}
                            value={questionText}
                            onChange={(e) => setQuestionText(e.target.value)}
                            placeholder={`e.g. Is attendance strict in ${teacherName}'s class?`}
                            required
                            aria-label="Your question"
                            className="qa-landscape-input"
                        />
                    </section>
                    <div className="form-buttons qa-form-buttons">
                        <button type="submit" disabled={submitting} className="btn-submit qa-submit" aria-busy={submitting}>
                            {submitting ? 'Sending...' : 'Send question'}
                        </button>
                    </div>
                </form>
            )}

            {loading ? (
                <div className="qa-skeleton" aria-label="Loading questions" role="status">
                    {[0, 1, 2].map((i) => (<div key={i} className="qa-skeleton-bar skeleton" />))}
                </div>
            ) : loadError && questions.length === 0 ? (
                <div className="error-message" role="alert">
                    {loadError} <button type="button" onClick={loadQuestions} className="retry-btn">Retry</button>
                </div>
            ) : questions.length === 0 ? (
                <EmptyState
                    icon="help"
                    title="No questions yet"
                    message="Ask the first question about this teacher."
                    compact
                />
            ) : (
                <>
                {loadError && (
                    <div className="error-message" role="alert">
                        {loadError} <button type="button" onClick={loadQuestions} className="retry-btn">Retry</button>
                    </div>
                )}
                <div className="qa-list">
                    {questions.map((q) => (
                        <div key={q.id} className="qa-item">
                            <div className="qa-question">
                                <span className="qa-q-badge">Q</span>
                                <p className="qa-question-text">{q.question}</p>
                                <span className="review-date">
                                    <Icon name="calendar" size={13} /> {formatDate(q.created_at)}
                                </span>
                            </div>
                            {q.answers.length > 0 && (
                                <div className="qa-answers">
                                    {q.answers.map((a) => (
                                        <div key={a.id} className="qa-answer">
                                            <span className="qa-a-badge">A</span>
                                            <p className="qa-answer-text">{a.answer}</p>
                                            <span className="review-date">
                                                <Icon name="calendar" size={13} /> {formatDate(a.created_at)}
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            )}
                            {openAnswerForms[q.id] ? (
                                <div className="qa-answer-form">
                                    <section className="form-section" aria-label="Your answer">
                                        <div className="form-section-head">
                                            <span className="form-section-num">1</span>
                                            <h4 className="form-section-title">Your Answer</h4>
                                            <span className="form-section-hint">required</span>
                                        </div>
                                        <textarea
                                            rows={3}
                                            value={answerTexts[q.id] || ''}
                                            onChange={(e) => setAnswerTexts(prev => ({ ...prev, [q.id]: e.target.value }))}
                                            placeholder="Share what you know..."
                                            aria-label="Your answer"
                                        />
                                    </section>
                                    <div className="qa-answer-form-actions">
                                        <button type="button" onClick={() => handleAnswer(q.id)} disabled={submitting} className="btn-submit">
                                            {submitting ? 'Posting...' : 'Post Answer'}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setOpenAnswerForms(prev => ({ ...prev, [q.id]: false }))}
                                            className="btn-cancel"
                                        >
                                            Cancel
                                        </button>
                                    </div>
                                </div>
                            ) : (
                                <button
                                    type="button"
                                    onClick={() => setOpenAnswerForms(prev => ({ ...prev, [q.id]: true }))}
                                    className="qa-reply-btn"
                                >
                                    <Icon name="message-circle" size={15} />
                                    <span>Answer</span>
                                </button>
                            )}
                        </div>
                    ))}
                </div>
                </>
            )}
        </div>
    );
};

export default QASection;
