import React, { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
import { useSearchParams, useParams, useNavigate, useLocation } from 'react-router-dom';
import {
    getTeachers,
    getDepartments,
    getRelatedTeachers,
    searchAllTeachers,
    getTeacherDetail,
    trackEvent,
    submitReview,
    getChatStatus
} from './services/api';
import {
    readSavedPage, savePage, loadSnapshot, pageFromSnapshot,
    readSavedDepartments, saveDepartments, searchWithSnapshotFallback,
    type TeacherPage,
} from './services/teacherSnapshot';
import { SITE_URL } from './utils/siteUrl';
import { applySeo } from './utils/seo';
import { mapTeacherDetail } from './utils/teacherDetail';
import { useAdmin, hasAdminHint } from './hooks/useAdmin';
import InstallPrompt from './components/InstallPrompt';
import PullToRefresh from './components/PullToRefresh';
import BottomNav from './components/BottomNav';
import ChatTabCat from './components/ChatTabCat';
import TeacherDetailView from './components/TeacherDetailView';
import ErrorBoundary from './components/ErrorBoundary';
import ChunkFallback from './components/ChunkFallback';
import AdminScreen from './components/AdminScreen';
import AppHeader from './components/AppHeader';
import AppFooter from './components/AppFooter';
import TeacherSidebar from './components/TeacherSidebar';
import { TeacherDetailSkeleton } from './components/Skeleton';
import WelcomePanel from './components/WelcomePanel';
import HomeIntro from './components/HomeIntro';
import { openChat } from './utils/chatEvents';
import CompareBar from './components/CompareBar';
import { AboutModal, ContactModal } from './components/InfoModals';
import { ToastHost } from './components/Toast';
import { haptic } from './utils/haptics';
import { filterDepartments } from './utils/departments';
import type { Teacher, TeacherDetail, Toast, ReviewQuery } from './types';
import './App.css';
import './styles-a11y.css';
import './styles-avatar.css';

// Compare picks survive a reload: the list is kept in localStorage (details are re-fetched, never stored).
const COMPARE_STORAGE_KEY = 'trs-compare-list';

/** Reads a saved compare list, tolerating anything else that might be in the key. */
const readSavedCompareList = (): Teacher[] => {
    try {
        const raw = window.localStorage.getItem(COMPARE_STORAGE_KEY);
        if (!raw) return [];
        const parsed: unknown = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((t): t is Teacher => !!t && typeof (t as Teacher).id === 'number');
    } catch {
        return [];
    }
};

// The compare screen is rarely opened, so it is split into its own chunk
// instead of shipping in the bundle every visitor downloads (the admin
// screens are split the same way inside AdminScreen).
const CompareView = lazy(() => import('./components/CompareView'));
// The review assistant only loads once the server says it is switched on.
const ChatWidget = lazy(() => import('./components/ChatWidget'));
// The Q&A board and the review form are opened by a click, not on the first
// screen, so they load on demand too.
const QuestionsView = lazy(() => import('./components/QuestionsView'));
const ReviewFormModal = lazy(() => import('./components/ReviewFormModal'));

// ========== MAIN APP ==========
const App: React.FC = () => {
    const [searchParams, setSearchParams] = useSearchParams();
    const { id: teacherIdParam } = useParams();
    const navigate = useNavigate();
    const location = useLocation();

    // State
    const [teachers, setTeachers] = useState<Teacher[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadingMore, setLoadingMore] = useState(false);
    const [currentPage, setCurrentPage] = useState(1);
    const [hasMore, setHasMore] = useState(true);
    const [totalTeachersCount, setTotalTeachersCount] = useState(0);
    const [isSearching, setIsSearching] = useState(false);
    const [searchResults, setSearchResults] = useState<Teacher[]>([]);
    // A failed search is NOT "no matches": keep it distinct so the sidebar
    // can offer Retry instead of the empty-results copy.
    const [searchError, setSearchError] = useState<string | null>(null);
    const [searchTerm, setSearchTerm] = useState('');
    // Latest-wins guard for search fetches, so a slower earlier query cannot
    // overwrite the results of the query the user actually settled on.
    const searchRequestRef = useRef(0);
    const [error, setError] = useState<string | null>(null);

    const [selectedTeacher, setSelectedTeacher] = useState<TeacherDetail | null>(null);
    // The detail page opens instantly on click and the data follows. Waiting
    // for the detail API before navigating left the click visibly doing
    // nothing for seconds (cold Render backend), which read as a broken
    // search: the box cleared, the homepage stayed, no feedback at all.
    // Starts true on a direct /teacher/:id load so the skeleton shows
    // instead of the welcome panel while the first fetch runs.
    const [teacherDetailLoading, setTeacherDetailLoading] = useState(() => Boolean(teacherIdParam));
    // Latest-wins guard for detail fetches, so a second click (or a route
    // effect) cannot let an older response overwrite the newest teacher.
    const detailRequestRef = useRef(0);
    const [reviewsLoadingMore, setReviewsLoadingMore] = useState(false);
    const [relatedTeachers, setRelatedTeachers] = useState<Teacher[]>([]);
    const [compareList, setCompareList] = useState<Teacher[]>(readSavedCompareList);
    const [isComparing, setIsComparing] = useState(false);
    const [isMobileViewport, setIsMobileViewport] = useState(() => window.innerWidth <= 768);
    const [compareDetails, setCompareDetails] = useState<TeacherDetail[]>([]);
    const [compareLoading, setCompareLoading] = useState(false);
    const [compareSearchTerm, setCompareSearchTerm] = useState('');
    const [showReviewForm, setShowReviewForm] = useState(false);
    const [reviewComment, setReviewComment] = useState('');
    const [reviewUserName, setReviewUserName] = useState('');
    const [reviewCourses, setReviewCourses] = useState<string[]>([]);
    const [qualityRating, setQualityRating] = useState<number | null>(null);
    const [attendanceRating, setAttendanceRating] = useState<number | null>(null);
    const [gradingRating, setGradingRating] = useState<number | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const [reviewError, setReviewError] = useState('');
    const [reviewSuccess, setReviewSuccess] = useState('');

    const [toasts, setToasts] = useState<Toast[]>([]);
    const toastIdRef = useRef(0);

    const mainContentRef = useRef<HTMLDivElement>(null);
    const listScrollPosRef = useRef(0);
    const searchInputRef = useRef<HTMLInputElement>(null);
    const compareSearchInputRef = useRef<HTMLInputElement>(null);

    const [showAboutModal, setShowAboutModal] = useState(false);
    const [showContactModal, setShowContactModal] = useState(false);
    const [showMobileMenu, setShowMobileMenu] = useState(false);
    const [headerScrolled, setHeaderScrolled] = useState(false);
    // Site-wide Q&A board (also keeps /questions working on a hard refresh)
    const [showQnA, setShowQnA] = useState(() => typeof window !== 'undefined' && window.location.pathname === '/questions');

    // Compact sticky header once the user scrolls past the hero
    useEffect(() => {
        const onScroll = () => setHeaderScrolled(window.scrollY > 80);
        window.addEventListener('scroll', onScroll, { passive: true });
        onScroll();
        return () => window.removeEventListener('scroll', onScroll);
    }, []);

    const [sortBy, setSortBy] = useState('reviews');
    const [departmentFilter, setDepartmentFilter] = useState('');
    const [departments, setDepartments] = useState<{ department: string; teacher_count: number }[]>([]);

    // ========== TOASTS ==========
    const showToast = useCallback((message: string, type: Toast['type'] = 'info') => {
        const id = ++toastIdRef.current;
        setToasts(prev => [...prev, { id, message, type }]);
    }, []);

    const dismissToast = useCallback((id: number) => {
        setToasts(prev => prev.filter(t => t.id !== id));
    }, []);

    // ========== TEACHER LOADING (PAGINATED) ==========
    // Page 1 shows a saved copy instantly (last-seen list, or the build
    // snapshot for first-time visitors) while the live request runs; the live
    // answer always replaces it. See services/teacherSnapshot.ts.
    // 'live' = the list came from the API; 'updating' = a saved copy is shown
    // and the live request is still running; 'offline' = a saved copy is
    // shown because the live request failed.
    const [listSource, setListSource] = useState<'live' | 'updating' | 'offline'>('live');
    // When the saved copy on screen was saved (ms), so the note can say
    // "as of <date>" for older copies; null for live lists.
    const [listAsOf, setListAsOf] = useState<number | null>(null);
    // Latest-wins guard: every page-1 load (sort/filter change, refresh)
    // starts a new list generation; responses for an older generation, on
    // any page, are dropped so an old sort never lands in the new list.
    const listRequestRef = useRef(0);
    const showingSavedRef = useRef(false);
    // sort|department of the live list currently on screen (null if none).
    const liveListKeyRef = useRef<string | null>(null);

    const loadTeachers = useCallback(async (page: number = 1, retryCount: number = 0) => {
        const department = departmentFilter || '';
        const listKey = `${sortBy}|${department}`;
        const generation = page === 1 ? ++listRequestRef.current : listRequestRef.current;
        const isCurrent = () => generation === listRequestRef.current;
        // A refresh/Retry of the live list already on screen keeps that list
        // up (no skeleton, no saved copy) until the new answer arrives.
        const refreshingLive = page === 1 && liveListKeyRef.current === listKey;
        let liveSettled = false;
        const showSaved = (saved: TeacherPage | null) => {
            if (!saved || liveSettled || !isCurrent()) return;
            showingSavedRef.current = true;
            liveListKeyRef.current = null;
            setTeachers(saved.teachers);
            setHasMore(saved.pagination.totalPages > 1);
            setTotalTeachersCount(saved.pagination.total);
            setListAsOf(saved.savedAt ?? null);
            setListSource('updating');
            setLoading(false);
        };
        try {
            if (page === 1) {
                // A new list replaces any “Show more” still loading for the old one.
                setLoadingMore(false);
                if (refreshingLive) {
                    // keep the current live list visible
                } else if (retryCount === 0) {
                    setLoading(true);
                    showingSavedRef.current = false;
                    const saved = readSavedPage(sortBy, department);
                    if (saved) showSaved(saved);
                    else loadSnapshot().then((snap) => { if (snap) showSaved(pageFromSnapshot(snap, sortBy, department)); });
                } else if (showingSavedRef.current) {
                    setLoading(false);
                    setListSource('updating');
                } else {
                    setLoading(true);
                }
            } else setLoadingMore(true);
            setError(null);

            const response = await getTeachers(page, sortBy, departmentFilter || undefined);
            liveSettled = true;
            if (!isCurrent()) return;
            const data = response.data;
            const newTeachers = data.teachers || [];

            if (page === 1) {
                setTeachers(newTeachers);
                showingSavedRef.current = false;
                liveListKeyRef.current = listKey;
                setListSource('live');
                setListAsOf(null);
                savePage(sortBy, department, data);
            } else {
                setTeachers(prev => [...prev, ...newTeachers]);
            }

            if (data.pagination) {
                setHasMore(page < data.pagination.totalPages);
                setTotalTeachersCount(data.pagination.total);
            }
        } catch (err) {
            liveSettled = true;
            if (!isCurrent()) return;
            console.error('Failed to load teachers:', err);
            const axiosErr = err as { code?: string; message?: string };
            if (retryCount === 0 && (axiosErr.code === 'ECONNABORTED' || axiosErr.message?.includes('timeout'))) {
                console.log('Auto-retrying after timeout...');
                setTimeout(() => loadTeachers(page, 1), 2000);
                return;
            }
            if (page === 1 && showingSavedRef.current) {
                // Keep the saved list on screen, clearly marked as not live,
                // instead of replacing it with an error.
                setListSource('offline');
            } else if (!(page === 1 && refreshingLive)) {
                // (A failed refresh of a live list keeps that list on screen.)
                setError('Failed to load teachers. Please refresh the page.');
            }
        } finally {
            if (isCurrent()) {
                if (page === 1) {
                    if (liveSettled) setLoading(false);
                } else setLoadingMore(false);
            }
        }
    }, [sortBy, departmentFilter]);

    // Load departments for the filter dropdown (and the admin department picker).
    // Re-run after any teacher add/edit/delete so new departments show up site-wide.
    // A saved copy fills the dropdown instantly; the live list replaces it.
    const loadDepartments = useCallback(() => {
        const saved = readSavedDepartments();
        if (saved) setDepartments((prev) => (prev.length ? prev : filterDepartments(saved)));
        else loadSnapshot().then((snap) => {
            if (snap && snap.departments.length) setDepartments((prev) => (prev.length ? prev : filterDepartments(snap.departments)));
        });
        getDepartments().then((res) => {
            if (res.data && Array.isArray(res.data)) {
                setDepartments(filterDepartments(res.data));
                saveDepartments(filterDepartments(res.data));
            }
        }).catch(() => { /* ignore */ });
    }, []);

    useEffect(() => {
        loadDepartments();
    }, [loadDepartments]);

    // Review assistant (Gemini): shown only when the backend has a key.
    const [chatEnabled, setChatEnabled] = useState(false);
    useEffect(() => {
        getChatStatus().then((res) => setChatEnabled(Boolean(res.data?.enabled))).catch(() => setChatEnabled(false));
    }, []);

    // ========== ADMIN (session, moderation data and actions) ==========
    const admin = useAdmin({
        location,
        navigate,
        showToast,
        loadTeachers,
        loadDepartments,
        selectedTeacher,
        setSelectedTeacher,
        setShowReviewForm,
    });
    const { isAdminLoggedIn, showAdminPanel, openAdminPanel, loadAdminData, checkAdminLogin } = admin;

    // Pull-to-refresh reloads the teacher list from page 1
    const handlePullRefresh = useCallback(() => { setCurrentPage(1); return loadTeachers(1); }, [loadTeachers]);

    // ========== SEARCH ==========
    // Typing filters the sidebar list to the matches as well as driving the
    // autocomplete dropdown. The URL already says ?search=... while typing,
    // so leaving the unfiltered "Most Reviews" list up read as search being
    // broken. handleSearch only runs once typing pauses (the autocomplete
    // reports the settled query after a 400ms debounce), so this is one
    // request per pause, not one per keystroke.
    const performSearch = useCallback(async (value: string) => {
        const requestId = ++searchRequestRef.current;
        setIsSearching(true);
        setSearchError(null);
        setLoading(true);
        // While a sleeping API wakes up, matches from the build snapshot are
        // shown after a short wait; the live results replace them.
        let showedProvisional = false;
        try {
            const res = await searchWithSnapshotFallback(searchAllTeachers(value, 50), value, 50, (matches) => {
                // No snapshot match proves nothing (the live search also
                // matches departments and similar-sounding names), so an empty
                // provisional result is ignored instead of flashing "No teachers match".
                if (requestId !== searchRequestRef.current || matches.length === 0) return;
                showedProvisional = true;
                setSearchResults(matches);
                setLoading(false);
            });
            if (requestId !== searchRequestRef.current) return;
            setSearchError(null);
            setSearchResults(res.data || []);
        } catch (searchErr) {
            if (requestId !== searchRequestRef.current) return;
            console.error('Search error:', searchErr);
            // Provisional snapshot matches stay on screen if we have them;
            // the error note (with Retry) renders alongside either way.
            if (!showedProvisional) setSearchResults([]);
            setSearchError('Search could not load. Check your connection and try again.');
        } finally {
            if (requestId === searchRequestRef.current) setLoading(false);
        }
    }, []);

    const handleSearch = useCallback((value: string) => {
        setSearchTerm(value);

        // The autocomplete reports the settled query (not every keystroke), so
        // the URL only updates once typing pauses. `replace` keeps the browser
        // history clean instead of adding one entry per character.
        setSearchParams((prev) => {
            const next = new URLSearchParams(prev);
            if (value) {
                next.set('search', value);
            } else {
                next.delete('search');
            }
            return next;
        }, { replace: true });

        // Only reload the full list on clear; otherwise filter it to the
        // matches so the list agrees with the ?search= URL and the "Found N
        // teachers matching ..." line.
        if (!value.trim()) {
            setIsSearching(false);
            setSearchError(null);
            setSearchResults([]);
            setCurrentPage(1);
            loadTeachers(1);
        } else {
            performSearch(value);
        }
    }, [setSearchParams, loadTeachers, performSearch]);

    const retrySearch = useCallback(() => {
        if (searchTerm.trim()) performSearch(searchTerm);
    }, [searchTerm, performSearch]);

    // Track mobile viewport for hiding the list when a detail page is open
    useEffect(() => {
        const onResize = () => setIsMobileViewport(window.innerWidth <= 768);
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, []);

    // Effects
    // Load page 2+ when "Show more" bumps currentPage. loadTeachers is read
    // through a ref: it changes identity on every sort/department change, and
    // re-running this effect then (currentPage still 2 for one render) fetched
    // page 2 of the new sort before the reset to page 1 below.
    const loadTeachersRef = useRef(loadTeachers);
    loadTeachersRef.current = loadTeachers;
    useEffect(() => {
        if (!isSearching && currentPage > 1) {
            loadTeachersRef.current(currentPage);
        }
    }, [currentPage, isSearching]);

    // Reload page 1 when sort or department filter changes
    useEffect(() => {
        if (!isSearching) {
            setCurrentPage(1);
            loadTeachers(1);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sortBy, departmentFilter]);

    // The first page itself is loaded by the sort/department effect above
    // (it also runs on mount); loading it here too sent a duplicate request.
    useEffect(() => {
        if (hasAdminHint()) checkAdminLogin();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Restore state from URL on mount
    useEffect(() => {
        const teacherId = teacherIdParam || searchParams.get('teacher');
        const searchQuery = searchParams.get('search');

        if (searchQuery) {
            setSearchTerm(searchQuery);
            performSearch(searchQuery);
        }

        if (teacherId) {
            (async () => {
                setTeacherDetailLoading(true);
                try {
                    const response = await getTeacherDetail(parseInt(teacherId));
                    setSelectedTeacher(mapTeacherDetail(response.data));
                } catch (err) {
                    console.error('Failed to restore teacher:', err);
                    // A wrong/removed teacher ID renders the normal list (an SPA
                    // cannot send a 404), so keep that soft-404 out of the index.
                    const status = (err as { response?: { status?: number } }).response?.status;
                    if (status === 404) {
                        const robots = document.head.querySelector('meta[name="robots"]');
                        if (robots) robots.setAttribute('content', 'noindex, nofollow');
                    }
                } finally {
                    setTeacherDetailLoading(false);
                }
            })();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Sync teacher detail when navigating between /teacher/:id pages (back/forward)
    useEffect(() => {
        if (!teacherIdParam) return;
        // A click is already fetching this teacher (handleTeacherClick
        // navigates first, then loads); do not fire a second request for it.
        if (teacherDetailLoading) return;
        if (selectedTeacher && selectedTeacher.id === parseInt(teacherIdParam)) return;
        (async () => {
            setTeacherDetailLoading(true);
            try {
                const response = await getTeacherDetail(parseInt(teacherIdParam));
                setSelectedTeacher(mapTeacherDetail(response.data));
            } catch (err) {
                console.error('Failed to restore teacher:', err);
                const status = (err as { response?: { status?: number } }).response?.status;
                if (status === 404) {
                    const robots = document.head.querySelector('meta[name="robots"]');
                    if (robots) robots.setAttribute('content', 'noindex, nofollow');
                }
            } finally {
                setTeacherDetailLoading(false);
            }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [teacherIdParam, teacherDetailLoading]);

    // Fetch the review form's code as soon as a teacher is open, so tapping
    // "Write a review" opens it without waiting for a download.
    useEffect(() => {
        if (selectedTeacher) import('./components/ReviewFormModal').catch(() => { /* loads on click instead */ });
    }, [selectedTeacher]);

    // Load related teachers in the same department
    useEffect(() => {
        if (!selectedTeacher) {
            setRelatedTeachers([]);
            return;
        }
        getRelatedTeachers(selectedTeacher.id).then((res) => {
            if (res.data && Array.isArray(res.data)) setRelatedTeachers(res.data);
        }).catch(() => setRelatedTeachers([]));
    }, [selectedTeacher?.id]); // eslint-disable-line react-hooks/exhaustive-deps

    // Dynamic page title + Open Graph + Twitter + canonical + JSON-LD for SEO
    useEffect(() => {
        const baseUrl = SITE_URL;
        const path = location.pathname;
        let title = 'UMT Teacher Reviews – Anonymous Reviews for UMT Professors';
        let description = 'Read and write anonymous reviews for UMT teachers. Find the best professors at University of Management and Technology, Lahore.';
        let url = baseUrl + '/';
        let noindex = false;
        let jsonLd: Record<string, unknown> | null = null;

        if (selectedTeacher) {
            title = `${selectedTeacher.name} - ${selectedTeacher.department} | UMT Teacher Reviews`;
            description = `Read anonymous student reviews for ${selectedTeacher.name} (${selectedTeacher.department}) at UMT Lahore. See how ${selectedTeacher.review_count || 0} students rated their teaching experience.`;
            url = `${baseUrl}/teacher/${selectedTeacher.id}`;
            jsonLd = {
                '@context': 'https://schema.org',
                '@type': 'Person',
                'name': selectedTeacher.name,
                'jobTitle': 'Professor',
                'worksFor': {
                    '@type': 'EducationalOrganization',
                    'name': 'University of Management and Technology',
                    'address': { '@type': 'PostalAddress', 'addressLocality': 'Lahore', 'addressCountry': 'PK' }
                },
                'url': url,
                'description': description
            };
        } else if (path === '/questions') {
            title = 'Questions & Answers | UMT Teacher Reviews';
            description = 'Ask and answer questions about UMT teachers: grading, attendance, exams, and teaching style.';
            url = `${baseUrl}/questions`;
        } else if (path === '/admin') {
            // The login panel has nothing to rank for and must never appear in
            // search results next to teacher pages.
            title = 'Admin | UMT Teacher Reviews';
            description = 'Admin sign-in for UMT Teacher Reviews.';
            url = `${baseUrl}/admin`;
            noindex = true;
        } else if (searchTerm) {
            title = `Search "${searchTerm}" | UMT Teacher Reviews`;
            description = `Search results for "${searchTerm}" among UMT teachers. Read anonymous student reviews at UMT Teacher Reviews.`;
            url = `${baseUrl}/?search=${encodeURIComponent(searchTerm)}`;
        }

        applySeo({ title, description, url, noindex });

        // Inject / update JSON-LD for teacher pages
        let existingLd = document.getElementById('teacher-jsonld') as HTMLScriptElement | null;
        if (jsonLd) {
            if (!existingLd) {
                existingLd = document.createElement('script');
                existingLd.id = 'teacher-jsonld';
                existingLd.type = 'application/ld+json';
                document.head.appendChild(existingLd);
            }
            existingLd.textContent = JSON.stringify(jsonLd);
        } else if (existingLd) {
            existingLd.remove();
        }
    }, [selectedTeacher, searchTerm, location.pathname]);

    const handleSubmitReview = useCallback(async (e: React.FormEvent) => {
        e.preventDefault();
        if (!selectedTeacher) {
            setReviewError('No teacher selected');
            return;
        }
        if (!reviewComment.trim()) {
            setReviewError('Please write at least 5 characters so your review is useful.');
            return;
        }
        if (reviewComment.trim().length < 5) {
            setReviewError('Please write at least 5 characters so the review is useful to other students.');
            return;
        }
        setSubmitting(true);
        setReviewError('');
        try {
            const reviewPayload: { teacher_id: number; comment: string; user_name: string; courses?: string[]; quality_rating?: number; attendance_rating?: number; grading_rating?: number } = {
                teacher_id: selectedTeacher.id,
                comment: reviewComment.trim(),
                user_name: reviewUserName.trim() || 'Anonymous',
            };
            if (reviewCourses.length > 0) reviewPayload.courses = reviewCourses;
            if (qualityRating) reviewPayload.quality_rating = qualityRating;
            if (attendanceRating) reviewPayload.attendance_rating = attendanceRating;
            if (gradingRating) reviewPayload.grading_rating = gradingRating;
            const res = await submitReview(reviewPayload);
            const pendingReview = Boolean(res.data?.pending);
            showToast(res.data?.message || 'Review submitted successfully!', pendingReview ? 'info' : 'success');
            haptic([12, 40, 12]);
            setShowReviewForm(false);
            setReviewComment('');
            setReviewUserName('');
            setReviewCourses([]);
            setQualityRating(null);
            setAttendanceRating(null);
            setGradingRating(null);
            setReviewError('');
            setReviewSuccess(pendingReview
                ? `Thank you. Your review of ${selectedTeacher.name} is with a moderator and will appear once approved.`
                : `Thank you. Your review of ${selectedTeacher.name} has been received.`);

            const response = await getTeacherDetail(selectedTeacher.id);
            setSelectedTeacher(mapTeacherDetail(response.data, selectedTeacher));
            await loadTeachers(1);
            // Public visitors must not trigger an authenticated admin reload.
            if (isAdminLoggedIn) await loadAdminData();
        } catch (err) {
            console.error('Submit error:', err);
            const axiosErr = err as { response?: { data?: { error?: string } } };
            setReviewError(axiosErr.response?.data?.error || 'Failed to submit review');
        } finally {
            setSubmitting(false);
        }
    }, [selectedTeacher, reviewComment, reviewUserName, reviewCourses, qualityRating, attendanceRating, gradingRating, loadTeachers, loadAdminData, isAdminLoggedIn, showToast]);

    const handleTeacherClick = useCallback(async (teacher: Teacher) => {
        searchInputRef.current?.blur();
        // Navigate FIRST, then load the detail: awaiting the detail API
        // before navigating left a suggestion click visibly doing nothing
        // for seconds on a slow/cold backend, which users read as "search
        // doesn't work". The detail skeleton shows while the data loads.
        const requestId = ++detailRequestRef.current;
        if (!selectedTeacher || selectedTeacher.id !== teacher.id) {
            setSelectedTeacher(null);
        }
        setTeacherDetailLoading(true);
        navigate(`/teacher/${teacher.id}`);
        try {
            const response = await getTeacherDetail(teacher.id);
            // A newer click wins: ignore this response if another teacher
            // was picked while it was in flight.
            if (requestId !== detailRequestRef.current) return;
            setSelectedTeacher(mapTeacherDetail(response.data));
            setShowReviewForm(false);
            setShowQnA(false);
            setReviewComment('');
            setReviewUserName('');
            setReviewCourses([]);
            setQualityRating(null);
            setAttendanceRating(null);
            setGradingRating(null);
            setReviewError('');
            setReviewSuccess('');

            // On mobile the detail opens as its own page (list is hidden):
            // remember list scroll position, then jump to the top of the page.
            if (window.innerWidth <= 768) {
                listScrollPosRef.current = window.scrollY;
                window.scrollTo({ top: 0, behavior: 'auto' });
            }
        } catch (error) {
            if (requestId !== detailRequestRef.current) return;
            console.error('Error loading teacher details:', error);
            showToast('Failed to load teacher details', 'error');
            clearSelectedTeacher();
        } finally {
            if (requestId === detailRequestRef.current) setTeacherDetailLoading(false);
        }
    }, [navigate, showToast, searchInputRef, selectedTeacher]);

    // Reviews are paginated (50/page): append the next page instead of replacing
    // the list the reader is already scrolling through.
    const handleLoadMoreTeacherReviews = useCallback(async () => {
        if (!selectedTeacher || reviewsLoadingMore) return;
        const nextPage = (selectedTeacher.review_pagination?.page || 1) + 1;
        setReviewsLoadingMore(true);
        try {
            const response = await getTeacherDetail(selectedTeacher.id, nextPage, 50, {
                sort: selectedTeacher.review_sort,
                course: selectedTeacher.review_course,
            });
            setSelectedTeacher((prev) => {
                if (!prev || prev.id !== selectedTeacher.id) return prev;
                const merged = mapTeacherDetail(response.data, prev);
                const seen = new Set((prev.reviews || []).map((review) => review.id));
                const extra = (merged.reviews || []).filter((review) => !seen.has(review.id));
                return { ...merged, reviews: [...(prev.reviews || []), ...extra] };
            });
        } catch (error) {
            console.error('Error loading more reviews:', error);
            showToast('Failed to load more reviews', 'error');
        } finally {
            setReviewsLoadingMore(false);
        }
    }, [selectedTeacher, reviewsLoadingMore, showToast]);

    // Sort ("Newest" / "Most helpful") or filter by course: reload page 1.
    const [reviewQueryLoading, setReviewQueryLoading] = useState(false);
    const handleChangeReviewQuery = useCallback(async (query: ReviewQuery) => {
        if (!selectedTeacher) return;
        const teacherId = selectedTeacher.id;
        setReviewQueryLoading(true);
        try {
            const response = await getTeacherDetail(teacherId, 1, 50, query);
            setSelectedTeacher((prev) => (prev && prev.id === teacherId ? mapTeacherDetail(response.data, prev) : prev));
        } catch (error) {
            console.error('Error filtering reviews:', error);
            showToast('Failed to load reviews', 'error');
        } finally {
            setReviewQueryLoading(false);
        }
    }, [selectedTeacher, showToast]);

    // Count one anonymous profile view per teacher per browser every 12 hours.
    useEffect(() => {
        const id = selectedTeacher?.id;
        if (!id) return;
        try {
            const key = 'trs-viewed-at';
            const now = Date.now();
            const seen: Record<string, number> = JSON.parse(localStorage.getItem(key) || '{}');
            if (now - (seen[id] || 0) < 12 * 60 * 60 * 1000) return;
            seen[id] = now;
            // Keep the map small: drop entries older than the window.
            const fresh = Object.fromEntries(Object.entries(seen).filter(([, t]) => now - t < 12 * 60 * 60 * 1000));
            localStorage.setItem(key, JSON.stringify(fresh));
            trackEvent({ type: 'teacher_view', teacher_id: id });
        } catch {
            // Storage blocked: skip counting.
        }
    }, [selectedTeacher?.id]);

    const restoreListScroll = useCallback(() => {
        if (window.innerWidth > 768) return;
        const pos = listScrollPosRef.current;
        setTimeout(() => {
            window.scrollTo({ top: pos, behavior: 'auto' });
        }, 60);
    }, []);

    const clearSelectedTeacher = () => {
        setSelectedTeacher(null);
        setShowReviewForm(false);
        setShowQnA(false);
        setReviewSuccess('');
        navigate('/');
        restoreListScroll();
    };

    // Clear the selected teacher when leaving the /teacher/:id view (e.g. browser back)
    useEffect(() => {
        if (!teacherIdParam && selectedTeacher && !isComparing) {
            setSelectedTeacher(null);
            setShowReviewForm(false);
            setReviewSuccess('');
            restoreListScroll();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [teacherIdParam]);

    // ========== TEACHER COMPARISON ==========
    const toggleCompare = useCallback((teacher: Teacher) => {
        haptic(8);
        setCompareList(prev => {
            const exists = prev.some(t => t.id === teacher.id);
            if (exists) return prev.filter(t => t.id !== teacher.id);
            if (prev.length >= 3) {
                showToast('You can compare up to 3 teachers at once', 'info');
                return prev;
            }
            return [...prev, teacher];
        });
    }, [showToast]);

    const clearCompare = useCallback(() => {
        setCompareList([]);
        setCompareDetails([]);
        setIsComparing(false);
    }, []);

    const fetchCompareDetails = useCallback(async (list: Teacher[]) => {
        setCompareLoading(true);
        try {
            const results = await Promise.all(list.map(t => getTeacherDetail(t.id)));
            const details: TeacherDetail[] = results.map((res) => mapTeacherDetail(res.data));
            setCompareDetails(details);
            return true;
        } catch (error) {
            console.error('Error loading compare data:', error);
            showToast('Failed to load comparison data', 'error');
            return false;
        } finally {
            setCompareLoading(false);
        }
    }, [showToast]);

    // Keep the saved compare list in step with the live one.
    useEffect(() => {
        try {
            window.localStorage.setItem(COMPARE_STORAGE_KEY, JSON.stringify(compareList));
        } catch {
            // Private mode / storage unavailable: comparing still works for the session.
        }
    }, [compareList]);

    // A restored list needs its details back before the table can render.
    const compareRestoredRef = useRef(false);
    useEffect(() => {
        if (compareRestoredRef.current) return;
        compareRestoredRef.current = true;
        if (compareList.length >= 2 && compareDetails.length === 0) {
            fetchCompareDetails(compareList);
        }
    }, [compareList, compareDetails.length, fetchCompareDetails]);

    const runCompare = useCallback(async () => {
        if (compareList.length < 2) {
            showToast('Select at least 2 teachers to compare', 'info');
            return;
        }
        const ok = await fetchCompareDetails(compareList);
        if (!ok) return;
        setIsComparing(true);
        setSelectedTeacher(null);
        navigate('/');
        // On mobile compare is its own page (list hidden): save scroll, go to top
        if (window.innerWidth <= 768) {
            listScrollPosRef.current = window.scrollY;
            window.scrollTo({ top: 0, behavior: 'auto' });
        }
    }, [compareList, fetchCompareDetails, navigate, showToast]);

    const handleCompareAdd = useCallback((teacher: Teacher) => {
        haptic(8);
        if (compareList.some(t => t.id === teacher.id)) {
            showToast('This teacher is already in the comparison', 'info');
            return;
        }
        if (compareList.length >= 3) {
            showToast('You can compare up to 3 teachers at once', 'info');
            return;
        }
        const next = [...compareList, teacher];
        setCompareList(next);
        if (next.length >= 2) {
            fetchCompareDetails(next);
        }
    }, [compareList, fetchCompareDetails, showToast]);

    const handleCardCompare = useCallback(async (teacher: Teacher) => {
        haptic(8);
        const exists = compareList.some(t => t.id === teacher.id);
        let next: Teacher[];
        if (exists) {
            next = compareList.filter(t => t.id !== teacher.id);
        } else if (compareList.length >= 3) {
            showToast('You can compare up to 3 teachers at once', 'info');
            return;
        } else {
            next = [...compareList, teacher];
        }
        setCompareList(next);
        setSelectedTeacher(null);
        setShowReviewForm(false);
        setIsComparing(true);
        navigate('/');
        if (next.length >= 2) {
            await fetchCompareDetails(next);
        }
        // Compare is a page on mobile (list hidden); on desktop just scroll to the panel
        if (window.innerWidth <= 768) {
            listScrollPosRef.current = window.scrollY;
            window.scrollTo({ top: 0, behavior: 'auto' });
        } else {
            setTimeout(() => mainContentRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
        }
    }, [compareList, fetchCompareDetails, navigate, showToast]);

    const displayTeachers = isSearching ? searchResults : teachers;

    // Picking a suggestion clears the search box and opens the teacher.
    const handleAutocompleteSelect = (teacher: Teacher) => {
        setSearchTerm('');
        setIsSearching(false);
        setSearchResults([]);
        setSearchParams((prev) => {
            const next = new URLSearchParams(prev);
            next.delete('search');
            return next;
        }, { replace: true });
        handleTeacherClick(teacher);
    };

    // "+" on a card or suggestion: desktop opens the compare panel right away,
    // mobile just adds to the compare bar (compare is its own page there).
    const handleCompareToggle = (teacher: Teacher) => {
        if (window.innerWidth > 768) {
            handleCardCompare(teacher);
        } else {
            toggleCompare(teacher);
        }
    };

    const loadMore = useCallback(() => {
        // Page 2 waits for the live page 1, so a saved list never mixes with live pages.
        if (!isSearching && hasMore && !loadingMore && listSource === 'live') {
            setCurrentPage(prev => prev + 1);
        }
    }, [isSearching, hasMore, loadingMore, listSource]);

    const handleLoadMoreTeachers = useCallback(() => {
        if (!loadingMore) {
            setCurrentPage(prev => prev + 1);
        }
    }, [loadingMore]);

    // ========== BOTTOM NAV (mobile) ==========
    const handleTabHome = useCallback(() => {
        haptic(10);
        setShowMobileMenu(false);
        setSelectedTeacher(null);
        setIsComparing(false);
        setShowQnA(false);
        setShowReviewForm(false);
        setReviewSuccess('');
        navigate('/');
        setTimeout(() => window.scrollTo({ top: 0, behavior: 'smooth' }), 80);
    }, [navigate]);

    // Open the site-wide Q&A board (header button + mobile bottom nav).
    const handleOpenQnA = useCallback(() => {
        haptic(10);
        setShowMobileMenu(false);
        setSelectedTeacher(null);
        setIsComparing(false);
        setShowReviewForm(false);
        setReviewSuccess('');
        setShowQnA(true);
        navigate('/questions');
        setTimeout(() => window.scrollTo({ top: 0, behavior: 'smooth' }), 80);
    }, [navigate]);

    const handleTabCompare = useCallback(() => {
        haptic(10);
        setShowMobileMenu(false);
        setSelectedTeacher(null);
        setShowQnA(false);
        setShowReviewForm(false);
        if (!isComparing) {
            navigate('/');
            setIsComparing(true);
            if (compareList.length >= 2) {
                runCompare();
            }
        }
        // Compare is a page on mobile (list hidden): go to top; desktop scrolls to panel
        if (window.innerWidth <= 768) {
            window.scrollTo({ top: 0, behavior: 'auto' });
        } else {
            setTimeout(() => {
                mainContentRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                compareSearchInputRef.current?.focus();
            }, 140);
        }
    }, [isComparing, compareList.length, runCompare, navigate]);

    const focusTeacherSearch = useCallback(() => {
        const input = searchInputRef.current;
        if (!input) return;
        input.scrollIntoView({ behavior: 'smooth', block: 'center' });
        input.focus({ preventScroll: true });
    }, []);

    const handleTabAdmin = useCallback(() => {
        haptic(10);
        setShowMobileMenu(false);
        openAdminPanel();
        if (isAdminLoggedIn) {
            loadAdminData();
            loadTeachers(1);
        }
    }, [isAdminLoggedIn, loadAdminData, loadTeachers, openAdminPanel]);

    // ========== RENDER ==========
    if (showAdminPanel) {
        return (
            <AdminScreen
                admin={admin}
                toasts={toasts}
                dismissToast={dismissToast}
                headerScrolled={headerScrolled}
                teachers={teachers}
                departments={departments}
                totalTeachersCount={totalTeachersCount}
                loadingMore={loadingMore}
                handleLoadMoreTeachers={handleLoadMoreTeachers}
            />
        );
    }

    return (
        <div className="app">
            <a className="skip-link" href="#main-content">Skip to main content</a>
            <ToastHost toasts={toasts} onDismiss={dismissToast} />
            {reviewSuccess && compareList.length === 0 && !isComparing && !showQnA && <InstallPrompt />}
            {/* Phones, home page only: never on top of a teacher page someone opened from a shared link. */}
            {!reviewSuccess && compareList.length === 0 && !isComparing && !showAdminPanel && location.pathname === '/' && <InstallPrompt trigger="visit" />}
            <PullToRefresh onRefresh={handlePullRefresh}>
                <AppHeader
                    showMobileMenu={showMobileMenu}
                    setShowMobileMenu={setShowMobileMenu}
                    handleTabHome={handleTabHome}
                    handleTabAdmin={handleTabAdmin}
                    handleOpenQnA={handleOpenQnA}
                    setShowContactModal={setShowContactModal}
                    setShowAboutModal={setShowAboutModal}
                    brandAsHeading={!selectedTeacher && !isComparing && !showQnA}
                />

                <div className={`container${selectedTeacher && !isComparing ? ' container-detail' : ''}`}>
                <TeacherSidebar
                    hiddenOnMobile={Boolean((selectedTeacher || isComparing || showQnA) && isMobileViewport)}
                    intro={isMobileViewport && !selectedTeacher && !isComparing && !showQnA && !isSearching
                        ? <HomeIntro totalTeachersCount={totalTeachersCount} departmentCount={departments.length} />
                        : null}
                    searchTerm={searchTerm}
                    handleSearch={handleSearch}
                    searchInputRef={searchInputRef}
                    handleAutocompleteSelect={handleAutocompleteSelect}
                    handleCompareToggle={handleCompareToggle}
                    compareList={compareList}
                    isSearching={isSearching}
                    searchResults={searchResults}
                    searchError={searchError}
                    retrySearch={retrySearch}
                    sortBy={sortBy}
                    setSortBy={setSortBy}
                    departmentFilter={departmentFilter}
                    setDepartmentFilter={setDepartmentFilter}
                    departments={departments}
                    loading={loading}
                    error={error}
                    loadTeachers={loadTeachers}
                    displayTeachers={displayTeachers}
                    handleTeacherClick={handleTeacherClick}
                    loadingMore={loadingMore}
                    hasMore={hasMore}
                    loadMore={loadMore}
                    teachers={teachers}
                    totalTeachersCount={totalTeachersCount}
                    listSource={isSearching ? 'live' : listSource}
                    listAsOf={listAsOf}
                />

                <main className={`main-content${selectedTeacher && !isComparing ? ' main-content-detail' : ''}`} id="main-content" tabIndex={-1} ref={mainContentRef}>
                <ErrorBoundary>
                    {showQnA ? (
                        <Suspense fallback={<ChunkFallback />}>
                        <QuestionsView onOpenTeacher={handleTeacherClick} onBack={handleTabHome} />
                        </Suspense>
                    ) : isComparing ? (
                        <Suspense fallback={<ChunkFallback />}>
                        <CompareView
                            compareDetails={compareDetails}
                            compareList={compareList}
                            compareSearchTerm={compareSearchTerm}
                            setCompareSearchTerm={setCompareSearchTerm}
                            compareSearchInputRef={compareSearchInputRef}
                            handleCompareAdd={handleCompareAdd}
                            setIsComparing={setIsComparing}
                            restoreListScroll={restoreListScroll}
                            handleTeacherClick={handleTeacherClick}
                            setCompareList={setCompareList}
                            setCompareDetails={setCompareDetails}
                        />
                        </Suspense>
                    ) : selectedTeacher ? (
                        <TeacherDetailView
                            selectedTeacher={selectedTeacher}
                            relatedTeachers={relatedTeachers}
                            reviewSuccess={reviewSuccess}
                            onDismissReviewSuccess={() => setReviewSuccess('')}
                            reviewError={reviewError}
                            onShowReviewForm={() => { if (selectedTeacher && selectedTeacher.id) setShowReviewForm(true); }}
                            onClearSelectedTeacher={clearSelectedTeacher}
                            onTeacherClick={handleTeacherClick}
                            showToast={showToast}
                            reviewsLoading={reviewsLoadingMore}
                            onLoadMoreReviews={handleLoadMoreTeacherReviews}
                            onChangeReviewQuery={handleChangeReviewQuery}
                            reviewQueryLoading={reviewQueryLoading}
                        />
                    ) : teacherDetailLoading ? (
                        <TeacherDetailSkeleton />
                    ) : (
                        <WelcomePanel
                            departments={departments}
                            teachers={teachers}
                            totalTeachersCount={totalTeachersCount}
                            chatEnabled={chatEnabled}
                            onFindTeacher={focusTeacherSearch}
                            onTeacherClick={handleTeacherClick}
                        />
                    )}
                </ErrorBoundary>
                </main>
            </div>

            <AppFooter />
            </PullToRefresh>
            {showAboutModal && (
                <AboutModal onClose={() => setShowAboutModal(false)} />
            )}
            {showContactModal && (
                <ContactModal onClose={() => setShowContactModal(false)} />
            )}
            {showReviewForm && selectedTeacher && (
                // The form is a separate download: if it cannot load (e.g. the
                // site was updated since this tab opened) say so in the modal
                // instead of crashing the page around it.
                <ErrorBoundary fallback={
                    <div className="modal-overlay" role="presentation" onClick={() => setShowReviewForm(false)}>
                        <div className="modal-content" role="alertdialog" aria-labelledby="review-load-error" onClick={(e) => e.stopPropagation()}>
                            <h2 id="review-load-error">The review form could not load</h2>
                            <p>The site was probably just updated, or the connection dropped. Reload the page to try again; nothing has been submitted.</p>
                            <div className="error-boundary-actions">
                                <button className="btn-submit" onClick={() => window.location.reload()}>Reload Page</button>
                                <button className="btn-cancel" onClick={() => setShowReviewForm(false)}>Close</button>
                            </div>
                        </div>
                    </div>
                }>
                <Suspense fallback={null}>
                <ReviewFormModal
                    selectedTeacher={selectedTeacher}
                    reviewComment={reviewComment}
                    setReviewComment={setReviewComment}
                    reviewUserName={reviewUserName}
                    setReviewUserName={setReviewUserName}
                    reviewCourses={reviewCourses}
                    setReviewCourses={setReviewCourses}
                    qualityRating={qualityRating}
                    setQualityRating={setQualityRating}
                    attendanceRating={attendanceRating}
                    setAttendanceRating={setAttendanceRating}
                    gradingRating={gradingRating}
                    setGradingRating={setGradingRating}
                    reviewError={reviewError}
                    submitting={submitting}
                    onSubmit={handleSubmitReview}
                    onClose={() => setShowReviewForm(false)}
                />
                </Suspense>
                </ErrorBoundary>
            )}
            {compareList.length > 0 && !isComparing && (
                <CompareBar
                    compareList={compareList}
                    compareLoading={compareLoading}
                    toggleCompare={toggleCompare}
                    clearCompare={clearCompare}
                    runCompare={runCompare}
                />
            )}
            {chatEnabled && (
                // Optional extra: if its code cannot load, leave it out quietly.
                <ErrorBoundary fallback={null}>
                <Suspense fallback={null}>
                    <ChatWidget
                        pageTeacher={selectedTeacher && !isComparing && !showQnA ? { id: selectedTeacher.id, name: selectedTeacher.name } : null}
                        onOpenTeacher={(t) => handleTeacherClick({ id: t.id, name: t.name, department: t.department, review_count: 0 })}
                        raised={compareList.length > 0 && !isComparing}
                    />
                </Suspense>
                </ErrorBoundary>
            )}
            <BottomNav
                items={[
                    { key: 'home', label: 'Home', icon: 'home', active: !isComparing && !showQnA && !selectedTeacher, onClick: handleTabHome },
                    { key: 'qna', label: 'Q&A', icon: 'message-square', active: showQnA, onClick: handleOpenQnA },
                    ...(chatEnabled ? [{ key: 'ai', label: 'Ask Mano', icon: 'message-circle' as const, iconNode: <ChatTabCat />, onClick: openChat }] : []),
                    { key: 'compare', label: 'Compare', icon: 'compare', active: isComparing, onClick: handleTabCompare },
                ]}
            />
        </div>
    );
};

export default App;
