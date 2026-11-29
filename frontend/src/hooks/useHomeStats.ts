import { useEffect, useState } from 'react';
import { getStats, type SiteStats } from '../services/api';
import { loadSnapshot, readSavedStats, saveStats } from '../services/teacherSnapshot';

// One request per page load, shared by the desktop hero and the mobile intro.
let pending: Promise<SiteStats | null> | null = null;
const loadOnce = () => {
    if (!pending) {
        pending = getStats()
            .then((s) => { saveStats(s); return s; })
            .catch(() => { pending = null; return null; });
    }
    return pending;
};

/**
 * Headline numbers for the home page; null until known (or if every source
 * fails). A saved copy (last visit, or the build snapshot) shows straight
 * away while the live numbers load, and the live numbers replace it.
 */
export const useHomeStats = (): SiteStats | null => {
    const [stats, setStats] = useState<SiteStats | null>(() => readSavedStats());
    useEffect(() => {
        let alive = true;
        let live = false;
        if (!readSavedStats()) {
            loadSnapshot().then((snap) => { if (alive && !live && snap?.stats) setStats(snap.stats); });
        }
        loadOnce().then((s) => { if (alive && s) { live = true; setStats(s); } });
        return () => { alive = false; };
    }, []);
    return stats;
};
