import React, { useState, useEffect, useRef } from 'react';
import { useParams, Link } from 'react-router-dom';
import { getTeachers } from '../services/api';
import TiltCard from './TiltCard';
import Avatar from './Avatar';
import { TeacherCardSkeleton } from './Skeleton';
import { SITE_URL } from '../utils/siteUrl';
import { applySeo } from '../utils/seo';
import { displayDepartment, isJunkDepartment } from '../utils/departments';

interface Teacher {
    id: number;
    name: string;
    department: string;
    review_count: number;
    image_url?: string;
}

const DepartmentPage: React.FC = () => {
    const { name } = useParams<{ name: string }>();
    const department = decodeURIComponent(name || '');
    // Placeholder values in the data ("journals", "No idea", "Visiting", …)
    // are not departments: no listing page for them (teachers stay
    // searchable from home). See utils/departments.ts.
    const junkDepartment = isJunkDepartment(department);
    const [teachers, setTeachers] = useState<Teacher[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadingMore, setLoadingMore] = useState(false);
    const [total, setTotal] = useState(0);
    const [page, setPage] = useState(1);
    const [totalPages, setTotalPages] = useState(1);
    // Fetch failure is distinct from a genuinely empty department: it shows
    // an error + Retry and must never trigger noindex (see robots effect).
    const [loadError, setLoadError] = useState(false);
    const [loadMoreError, setLoadMoreError] = useState(false);
    const [retryCount, setRetryCount] = useState(0);
    // Bumped whenever the department changes so a slow "load more" for the old
    // department cannot append its rows to the new one.
    const loadGeneration = useRef(0);

    useEffect(() => {
        if (junkDepartment) {
            applySeo({
                title: 'Department not found | UMT Teacher Reviews',
                description: 'Browse UMT Lahore teachers and read anonymous student reviews.',
                url: `${SITE_URL}/`,
                noindex: true,
            });
            setLoading(false);
            return undefined;
        }
        const baseUrl = SITE_URL;
        const title = `${department} Teachers | UMT Teacher Reviews`;
        const description = `Browse ${department} teachers at UMT Lahore. Read anonymous student reviews and find the best professors.`;
        const url = `${baseUrl}/department/${encodeURIComponent(department)}`;

        applySeo({ title, description, url });

        let cancelled = false;
        loadGeneration.current += 1;
        setLoading(true);
        setLoadError(false);
        setLoadMoreError(false);
        setPage(1);
        getTeachers(1, 'name', department).then((res) => {
            if (cancelled) return;
            setTeachers(res.data.teachers || []);
            setTotal(res.data.pagination?.total || 0);
            setTotalPages(res.data.pagination?.totalPages || 1);
        }).catch(() => {
            if (!cancelled) { setLoadError(true); setTotal(0); }
        }).finally(() => {
            if (!cancelled) setLoading(false);
        });
        return () => { cancelled = true; };
    }, [department, retryCount, junkDepartment]);

    // An empty result usually means the department name in the URL is wrong
    // (or the department was renamed), so keep the soft-404 out of the index.
    // A fetch failure proves nothing about the department: never noindex on
    // error, or a transient outage during a crawl deindexes a real page.
    useEffect(() => {
        if (loading) return;
        const robots = document.head.querySelector('meta[name="robots"]');
        if (robots) {
            robots.setAttribute('content', junkDepartment || (!loadError && teachers.length === 0) ? 'noindex, nofollow' : 'index, follow');
        }
    }, [loading, teachers.length, loadError, junkDepartment]);

    // The API pages at 20 rows by default; the largest department has ~290
    // teachers, so the first page alone used to hide most of it.
    const handleLoadMore = async () => {
        const nextPage = page + 1;
        const generation = loadGeneration.current;
        setLoadingMore(true);
        setLoadMoreError(false);
        try {
            const res = await getTeachers(nextPage, 'name', department);
            if (generation !== loadGeneration.current) return;
            setTeachers((prev) => [...prev, ...(res.data.teachers || [])]);
            setPage(nextPage);
            setTotalPages(res.data.pagination?.totalPages || nextPage);
            setTotal(res.data.pagination?.total ?? total);
        } catch {
            // Keep what is already on screen; the button stays available.
            if (generation === loadGeneration.current) setLoadMoreError(true);
        } finally {
            setLoadingMore(false);
        }
    };

    if (junkDepartment) {
        return (
            <div className="app">
                <header className="header">
                    <h1 style={{ margin: 0 }} className="dept-page-title">Department not found</h1>
                    <p>This is not a UMT department. Teachers are still searchable from the home page.</p>
                    <Link to="/" className="admin-login-btn">← Back to Home</Link>
                </header>
            </div>
        );
    }

    return (
        <div className="app">
            <header className="header">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '15px', flexWrap: 'wrap' }}>
                    <img
                        src={`${import.meta.env.BASE_URL}umt-logo.webp`}
                        alt="UMT Logo"
                        width={60}
                        height={57}
                        decoding="async"
                        style={{ height: '60px', width: 'auto' }}
                    />
                    <h1 style={{ margin: 0 }} className="dept-page-title">{department} Teachers</h1>
                </div>
                <p>{total} teacher{total !== 1 ? 's' : ''} in this department at UMT</p>
                <Link to="/" className="admin-login-btn">← Back to Home</Link>
            </header>
            <div className="container">
                <div className="teacher-list" style={{ maxWidth: '720px', margin: '0 auto', width: '100%' }}>
                    {loading ? (
                        <>
                            {Array.from({ length: 6 }).map((_, i) => <TeacherCardSkeleton key={i} />)}
                        </>
                    ) : loadError ? (
                        <div className="error-message" role="alert">
                            Teachers could not load. Check your connection and try again.{' '}
                            <button type="button" onClick={() => setRetryCount((c) => c + 1)} className="retry-btn">Retry</button>
                        </div>
                    ) : teachers.length === 0 ? (
                        <div className="no-results">No teachers found in this department.</div>
                    ) : (
                        <>
                            {teachers.map((teacher: Teacher, index: number) => (
                                <div
                                    key={teacher.id}
                                    className="teacher-card-enter"
                                    style={{ animationDelay: `${Math.min(index * 0.06, 0.6)}s` }}
                                >
                                    <TiltCard className="teacher-card">
                                        <Link
                                            to={`/teacher/${teacher.id}`}
                                            style={{ display: 'contents' }}
                                            aria-label={`View reviews for ${teacher.name}`}
                                        >
                                            <Avatar name={teacher.name} imageUrl={teacher.image_url} department={teacher.department} className="teacher-card-image" size={56} priority={index < 6} />
                                            <div className="teacher-card-info">
                                                <h3>{teacher.name}</h3>
                                                <p className="department">{displayDepartment(teacher.department) || '—'}</p>
                                                <span className="reviews-count">{teacher.review_count} {teacher.review_count === 1 ? 'review' : 'reviews'}</span>
                                            </div>
                                        </Link>
                                    </TiltCard>
                                </div>
                            ))}
                            {loadMoreError && (
                                <div className="error-message" role="alert">
                                    More teachers could not load.{' '}
                                    <button type="button" onClick={handleLoadMore} className="retry-btn">Retry</button>
                                </div>
                            )}
                            {page < totalPages && (
                                <button
                                    type="button"
                                    className="load-more-btn"
                                    onClick={handleLoadMore}
                                    disabled={loadingMore}
                                    style={{ marginTop: '1rem', width: '100%' }}
                                >
                                    {loadingMore ? 'Loading…' : `Load more teachers (${teachers.length} of ${total})`}
                                </button>
                            )}
                        </>
                    )}
                </div>
            </div>
            <footer className="app-footer">
                <div className="footer-content">
                    <p>© {new Date().getFullYear()} UMT Teacher Reviews. All rights reserved.</p>
                    <p className="footer-links">
                        <a href="/privacy">Privacy Policy</a> · <a href="/terms">Terms of Use</a> · <a href="/dmca">DMCA &amp; Content Removal</a> · <a href="/contact">Contact</a>
                    </p>
                </div>
            </footer>
        </div>
    );
};

export default DepartmentPage;
