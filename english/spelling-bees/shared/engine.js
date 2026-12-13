// Spelling Bee - Shared Game Engine
// Usage: SpellingBeeEngine.init({ words, setId, title, icon, description })

var SpellingBeeEngine = (function () {
    // --- Configuration (set by init) ---
    var config = {
        words: [],
        setId: "",
        title: "Spelling Bee",
        icon: "\uD83D\uDC1D",
        description: "Listen and spell.",
        maxAttempts: 3,
        masteryThreshold: 3,
        wordsPerRound: 0, // 0 = use all words; >0 = pick N words per round (tournament mode)
        translations: {}, // optional: lowercase word -> Czech translation
        cover: null,      // optional: URL to cover image (shown on welcome screen)
        audioPath: null,  // optional: base URL for pre-recorded MP3 files (e.g. '../2026-01-26/audio/')
        showProgress: false, // if true: track seen words + show progress bar on welcome screen
    };

    // --- Internal State ---
    var state = {
        currentWords: [],
        currentIndex: 0,
        score: 0,
        attempt: 0,
        streak: 0,
        bestStreak: 0,
        totalAttempts: 0,
        wrongAttempts: 0,
        sessionMistakes: [],
        isReviewingError: false,
        mode: "all",
        firstAttemptWrong: false,
    };

    // --- DOM References ---
    var dom = {};

    function cacheDom() {
        dom.welcomeScreen = document.getElementById("welcome-screen");
        dom.gameZone = document.getElementById("game-zone");
        dom.finalScreen = document.getElementById("final-screen");
        dom.headerIcon = document.getElementById("header-icon");
        dom.headerTitle = document.getElementById("header-title");
        dom.headerDesc = document.getElementById("header-desc");
        dom.audioBtn = document.getElementById("audio-btn");
        dom.slowBtn = document.getElementById("slow-btn");
        dom.userInput = document.getElementById("user-input");
        dom.submitBtn = document.getElementById("submit-btn");
        dom.nextBtn = document.getElementById("next-btn");
        dom.feedback = document.getElementById("feedback");
        dom.scoreBar = document.getElementById("score-bar");
        dom.progressFill = document.getElementById("progress-fill");
        dom.finalScore = document.getElementById("final-score");
        dom.mistakesContainer = document.getElementById("mistakes-container");
        dom.mistakesDisplay = document.getElementById("mistakes-display");
        dom.startAllBtn = document.getElementById("start-all-btn");
        dom.startMistakesBtn = document.getElementById("start-mistakes-btn");
        dom.retryMistakesBtn = document.getElementById("retry-mistakes-btn");
        dom.playAgainBtn = document.getElementById("play-again-btn");
        dom.mistakePills = document.getElementById("mistake-pills");
        dom.mistakesGroup = document.getElementById("mistakes-group");
        dom.leaderboardZone = document.getElementById("leaderboard-zone");
        dom.setCover = document.getElementById("set-cover");
        dom.backLink = document.getElementById("back-link");
        dom.wordCardsGrid = document.getElementById("word-cards-grid");

        // Create translation display element if not already in HTML
        dom.translationDisplay = document.getElementById("translation-display");
        if (!dom.translationDisplay) {
            dom.translationDisplay = document.createElement("div");
            dom.translationDisplay.id = "translation-display";
            var inputEl = document.getElementById("user-input");
            inputEl.parentNode.insertBefore(dom.translationDisplay, inputEl);
        }
    }

    // =====================
    // localStorage Tracking
    // =====================

    function getStorageKey() {
        return "hippo-spelling-mistakes-" + config.setId;
    }

    function loadMistakes() {
        try {
            var raw = localStorage.getItem(getStorageKey());
            return raw ? JSON.parse(raw) : {};
        } catch (e) {
            return {};
        }
    }

    function saveMistakes(data) {
        try {
            localStorage.setItem(getStorageKey(), JSON.stringify(data));
        } catch (e) {
            /* silently fail in private browsing */
        }
    }

    // --- Seen-word tracking (for progress bar) ---

    function getSeenKey() {
        return "hippo-seen-" + config.setId;
    }

    function loadSeen() {
        try {
            var r = localStorage.getItem(getSeenKey());
            return r ? JSON.parse(r) : {};
        } catch (e) {
            return {};
        }
    }

    function saveSeen(d) {
        try { localStorage.setItem(getSeenKey(), JSON.stringify(d)); } catch (e) {}
    }

    function markWordsAsSeen(wordList) {
        if (!config.showProgress) return;
        var data = loadSeen();
        wordList.forEach(function (w) { data[w.toLowerCase()] = true; });
        saveSeen(data);
    }

    function recordWrong(word) {
        var data = loadMistakes();
        var key = word.toLowerCase();
        if (!data[key]) {
            data[key] = { count: 0, streak: 0 };
        }
        data[key].count++;
        data[key].streak = 0;
        saveMistakes(data);
    }

    function recordCorrectFirstAttempt(word) {
        var data = loadMistakes();
        var key = word.toLowerCase();
        if (data[key]) {
            data[key].streak++;
            if (data[key].streak >= config.masteryThreshold) {
                delete data[key];
                saveMistakes(data);
                return true; // mastered!
            }
            saveMistakes(data);
        }
        return false;
    }

    function recordCorrectRetry(word) {
        // Correct on 2nd/3rd attempt: add to mistakes (first attempt was wrong), reset streak
        var data = loadMistakes();
        var key = word.toLowerCase();
        if (!data[key]) {
            data[key] = { count: 0, streak: 0 };
        }
        data[key].streak = 0;
        saveMistakes(data);
    }

    function getMistakeWords() {
        var data = loadMistakes();
        var mistakeKeys = {};
        for (var key in data) {
            if (data.hasOwnProperty(key)) {
                mistakeKeys[key] = true;
            }
        }
        return config.words.filter(function (w) {
            return mistakeKeys[w.toLowerCase()];
        });
    }

    function computeMasteredCount() {
        if (!config.showProgress) return 0;
        var seenData = loadSeen();
        var mistakeData = loadMistakes();
        return config.words.filter(function (w) {
            var key = w.toLowerCase();
            return seenData[key] && !mistakeData[key];
        }).length;
    }

    // =====================
    // Leaderboard (Firebase)
    // =====================

    var firebaseReady = false;
    var db = null;

    function loadFirebaseSDK(callback) {
        if (typeof FIREBASE_CONFIG === "undefined" || !FIREBASE_CONFIG) return;
        if (window.firebase && window.firebase.firestore) {
            if (!db) {
                firebase.initializeApp(FIREBASE_CONFIG);
                db = firebase.firestore();
            }
            firebaseReady = true;
            if (callback) callback();
            return;
        }
        var s1 = document.createElement("script");
        s1.src = "https://www.gstatic.com/firebasejs/10.14.0/firebase-app-compat.js";
        s1.onload = function () {
            var s2 = document.createElement("script");
            s2.src = "https://www.gstatic.com/firebasejs/10.14.0/firebase-firestore-compat.js";
            s2.onload = function () {
                firebase.initializeApp(FIREBASE_CONFIG);
                db = firebase.firestore();
                firebaseReady = true;
                if (callback) callback();
            };
            document.head.appendChild(s2);
        };
        document.head.appendChild(s1);
    }

    function loadNickname() {
        try {
            return localStorage.getItem("hippo-player-nickname") || "";
        } catch (e) {
            return "";
        }
    }

    function saveNickname(name) {
        try {
            localStorage.setItem("hippo-player-nickname", name);
        } catch (e) { /* ignore */ }
    }

    function getScoreDocRef(nicknameKey) {
        return db.collection("leaderboards").doc(config.setId)
            .collection("scores").doc(nicknameKey);
    }

    // Počet chyb záznamu; starší záznamy nemají wrongAttempts → odhad z totalAttempts
    function entryMistakes(e) {
        if (e.wrongAttempts != null) return e.wrongAttempts;
        if (e.totalAttempts != null) return e.totalAttempts - e.total;
        return Infinity;
    }

    // Výsledek ze starší verze setu (jiný počet slov, např. před rozšířením)
    function isOldVersion(e) {
        return e.total !== config.words.length;
    }

    // Pořadí bez data: aktuální verze setu → score% desc → chyby asc → počet slov desc → bestStreak desc.
    // Starší verze jdou pod aktuální: rozšířený set je nová výzva, staré výsledky jen nemažeme.
    // Chyby místo pokusů: kdo zvládne víc slov, nesmí prohrát.
    // < 0 = a je lepší, 0 = shoda (stejné místo)
    function compareScores(a, b) {
        var oldA = isOldVersion(a), oldB = isOldVersion(b);
        if (oldA !== oldB) return oldA ? 1 : -1;
        var pctA = a.score / a.total;
        var pctB = b.score / b.total;
        if (pctB !== pctA) return pctB - pctA;
        var mA = entryMistakes(a), mB = entryMistakes(b);
        if (mA !== mB) return mA < mB ? -1 : 1;
        if (b.total !== a.total) return b.total - a.total;
        return (b.bestStreak || 0) - (a.bestStreak || 0);
    }

    function saveScore(nickname, callback) {
        if (!db || !nickname) { if (callback) callback(); return; }
        var key = nickname.toLowerCase().trim();
        var docRef = getScoreDocRef(key);

        var newData = {
            nickname: nickname.trim(),
            score: state.score,
            total: state.currentWords.length,
            totalAttempts: state.totalAttempts,
            wrongAttempts: state.wrongAttempts,
            bestStreak: state.bestStreak,
            date: new Date().toISOString()
        };

        docRef.get().then(function (doc) {
            if (doc.exists) {
                if (compareScores(newData, doc.data()) >= 0) {
                    if (callback) callback();
                    return;
                }
            }
            docRef.set(newData).then(function () {
                if (callback) callback();
            }).catch(function (err) {
                console.error("[Hippo]", err);
                if (callback) callback();
            });
        }).catch(function (err) {
            console.error("[Hippo]", err);
            docRef.set(newData).then(function () {
                if (callback) callback();
            }).catch(function (err2) {
                console.error("[Hippo]", err2);
                if (callback) callback();
            });
        });
    }

    function saveMasteryScore(nickname, callback) {
        if (!db || !nickname) { if (callback) callback(); return; }
        var key = nickname.toLowerCase().trim();
        var newCount = computeMasteredCount();
        var docRef = getScoreDocRef(key);

        docRef.get().then(function (doc) {
            if (doc.exists) {
                var existing = doc.data();
                if (newCount <= (existing.masteredCount || 0)) {
                    // No improvement — just refresh leaderboard
                    if (callback) callback();
                    return;
                }
            }
            var originalDate = (doc.exists && doc.data().date) ? doc.data().date : new Date().toISOString();
            docRef.set({
                nickname: nickname.trim(),
                masteredCount: newCount,
                totalWords: config.words.length,
                date: originalDate
            }).then(function () {
                if (callback) callback();
            }).catch(function (err) {
                console.error("[Hippo] saveMasteryScore set failed:", err);
                if (callback) callback();
            });
        }).catch(function (err) {
            console.error("[Hippo] saveMasteryScore get failed:", err);
            docRef.set({
                nickname: nickname.trim(),
                masteredCount: computeMasteredCount(),
                totalWords: config.words.length,
                date: new Date().toISOString()
            }).then(function () {
                if (callback) callback();
            }).catch(function (err2) {
                console.error("[Hippo] saveMasteryScore fallback set failed:", err2);
                if (callback) callback();
            });
        });
    }

    function loadLeaderboard(callback) {
        if (!db) { callback([]); return; }
        db.collection("leaderboards").doc(config.setId)
            .collection("scores")
            .limit(100)
            .get()
            .then(function (snapshot) {
                var entries = [];
                snapshot.forEach(function (doc) {
                    entries.push(doc.data());
                });
                // Client-side sort
                if (config.showProgress) {
                    // Mastery sort: most mastered words first, first-achiever wins ties
                    entries.sort(function (a, b) {
                        var ca = a.masteredCount || 0, cb = b.masteredCount || 0;
                        if (cb !== ca) return cb - ca;
                        return new Date(a.date) - new Date(b.date);
                    });
                } else {
                    // Standard sort for regular sets
                    entries.sort(function (a, b) {
                        return compareScores(a, b) || (new Date(a.date) - new Date(b.date));
                    });
                }
                callback(entries);
            })
            .catch(function () {
                callback([]);
            });
    }

    function renderSavePanel() {
        var existing = document.getElementById("save-score-panel");
        if (existing) existing.remove();

        if (state.score <= 0 || !firebaseReady) return;

        var panel = document.createElement("div");
        panel.id = "save-score-panel";
        panel.className = "save-score-panel";
        panel.innerHTML =
            '<div class="save-score-title">Save your score?</div>' +
            '<div class="save-score-row">' +
            '<input type="text" id="nickname-input" class="nickname-input" ' +
            'placeholder="Your name..." maxlength="15" autocomplete="off" ' +
            'value="' + loadNickname().replace(/"/g, '&quot;') + '" />' +
            '<button id="save-score-btn" class="btn-save-score">Save</button>' +
            '</div>';

        if (dom.leaderboardZone) {
            dom.leaderboardZone.innerHTML = "";
            dom.leaderboardZone.appendChild(panel);
        } else if (dom.playAgainBtn) {
            dom.finalScreen.insertBefore(panel, dom.playAgainBtn);
        } else {
            dom.finalScreen.appendChild(panel);
        }

        // Show existing leaderboard below the save panel so first-time players
        // can see who's already on the board (important for tournament mode)
        if (config.showProgress) {
            loadLeaderboard(function (entries) {
                var existing = panel.nextSibling && panel.nextSibling.classList &&
                    panel.nextSibling.classList.contains("leaderboard-container")
                    ? panel.nextSibling : null;
                if (existing) existing.remove();
                if (entries.length > 0) {
                    var lbEl = buildLeaderboardElement(entries, loadNickname());
                    lbEl.classList.add("is-loaded");
                    panel.after ? panel.after(lbEl) : panel.parentNode.insertBefore(lbEl, panel.nextSibling);
                }
            });
        }

        var input = document.getElementById("nickname-input");
        var btn = document.getElementById("save-score-btn");

        btn.addEventListener("click", function () {
            var nick = input.value.trim();
            if (!nick) {
                input.classList.add("nickname-error");
                input.focus();
                setTimeout(function () {
                    input.classList.remove("nickname-error");
                }, 600);
                return;
            }
            saveNickname(nick);
            if (config.showProgress) {
                try { localStorage.setItem(getMasterySavedKey(), '1'); } catch (e) {}
            }
            btn.disabled = true;
            btn.textContent = "Saving...";
            var saveFn = config.showProgress ? saveMasteryScore : saveScore;
            saveFn(nick, function () {
                panel.remove();
                loadLeaderboard(function (entries) {
                    renderLeaderboard(entries, nick);
                    var currentRow = dom.finalScreen.querySelector(".leaderboard-current");
                    if (currentRow) {
                        currentRow.scrollIntoView({ behavior: "smooth", block: "center" });
                    } else {
                        var lb = dom.finalScreen.querySelector(".leaderboard-container");
                        if (lb) lb.scrollIntoView({ behavior: "smooth", block: "nearest" });
                    }
                });
            });
        });

        input.addEventListener("keydown", function (e) {
            if (e.key === "Enter") btn.click();
        });
    }

    function getMasterySavedKey() {
        return "hippo-mastery-saved-" + config.setId;
    }

    function renderMasteryPanel() {
        var nick = loadNickname();
        var alreadySaved = localStorage.getItem(getMasterySavedKey());
        if (nick && alreadySaved && firebaseReady) {
            // Returning player — auto-update silently
            saveMasteryScore(nick, function () {
                loadLeaderboard(function (entries) {
                    renderLeaderboard(entries, nick);
                });
            });
        } else if (firebaseReady) {
            // First time in this tournament — show save panel
            renderSavePanel();
        }
    }

    function buildLeaderboardElement(entries, currentNickname) {
        var container = document.createElement("div");
        container.className = "leaderboard-container";

        var title = document.createElement("div");
        title.className = "leaderboard-title";
        title.textContent = "\uD83C\uDFC6 Leaderboard";
        container.appendChild(title);

        if (!entries || entries.length === 0) {
            var empty = document.createElement("div");
            empty.className = "leaderboard-empty";
            empty.textContent = "No scores yet \u2014 be the first!";
            container.appendChild(empty);
            return container;
        }

        var medalEmoji = ["\uD83E\uDD47", "\uD83E\uDD48", "\uD83E\uDD49"];
        var maxDisplay = 30;
        var displayRank = 1;
        var currentTotal = config.words.length;

        for (var i = 0; i < Math.min(entries.length, maxDisplay); i++) {
            var entry = entries[i];
            var row = document.createElement("div");
            row.className = "leaderboard-row";

            if (currentNickname &&
                entry.nickname.toLowerCase().trim() === currentNickname.toLowerCase().trim()) {
                row.classList.add("leaderboard-current");
            }

            if (config.showProgress) {
                // --- Mastery leaderboard row ---
                var mc = entry.masteredCount || 0;
                if (i > 0 && (entries[i - 1].masteredCount || 0) !== mc) {
                    displayRank = i + 1;
                }
                var rank = displayRank <= 3 ? medalEmoji[displayRank - 1] : displayRank + ".";
                var badge = mc === currentTotal
                    ? '<span class="lb-perfect-label">\u2B50 All done!</span>'
                    : '<span class="lb-perfect-label"></span>';
                row.title = entry.nickname + " \u2014 " + mc + " / " + currentTotal + " words mastered";
                row.innerHTML =
                    '<span class="lb-rank">' + rank + '</span>' +
                    '<span class="lb-name">' + entry.nickname + '</span>' +
                    '<span class="lb-score">' + mc + '\u00A0/\u00A0' + currentTotal + '</span>' +
                    badge;
            } else {
                // --- Standard leaderboard row ---
                if (i > 0 && compareScores(entry, entries[i - 1]) !== 0) {
                    displayRank = i + 1;
                }
                var oldVersion = isOldVersion(entry);
                // Medaile jen za aktuální verzi setu
                var rank = (displayRank <= 3 && !oldVersion) ? medalEmoji[displayRank - 1] : displayRank + ".";
                var pct = Math.round((entry.score / entry.total) * 100);
                // wrongAttempts = přesný počet chyb; starší záznamy ho nemají → odhad z totalAttempts
                var mistakes = entryMistakes(entry);
                if (mistakes === Infinity) mistakes = null;
                var extraHtml;
                if (pct === 100) {
                    extraHtml = '<span class="lb-perfect-label">\uD83C\uDFAF Perfect!</span>';
                } else {
                    var mistakesHtml;
                    if (mistakes === null) {
                        mistakesHtml = '<span class="lb-attempts"></span>';
                    } else {
                        mistakesHtml = '<span class="lb-attempts">\u274C\u00A0' + mistakes + '</span>';
                    }
                    var streakHtml = entry.bestStreak >= 3
                        ? '<span class="lb-streak">\uD83D\uDD25\u00A0' + entry.bestStreak + '</span>'
                        : '<span class="lb-streak"></span>';
                    extraHtml = streakHtml + mistakesHtml;
                }
                var mistakeWord = (mistakes === 1) ? '1 mistake' : (mistakes > 1 ? mistakes + ' mistakes' : 'no mistakes');
                var tooltip = entry.nickname + ' \u2014 ' + entry.score + '/' + entry.total + ' correct'
                    + (entry.bestStreak >= 3 ? ' \u00B7 best streak: ' + entry.bestStreak : '')
                    + ' \u00B7 ' + mistakeWord
                    + (oldVersion ? ' \u00B7 older version of this set (' + entry.total + ' words)' : '');
                row.title = tooltip;
                if (oldVersion) row.classList.add("leaderboard-old");
                row.innerHTML =
                    '<span class="lb-rank">' + rank + '</span>' +
                    '<span class="lb-name">' + entry.nickname + '</span>' +
                    (oldVersion ? '<span class="lb-old-badge">' + entry.total + ' words</span>' : '') +
                    '<span class="lb-score">' + pct + '%</span>' + extraHtml;
            }

            container.appendChild(row);
        }

        return container;
    }

    function renderLeaderboard(entries, currentNickname) {
        var el = buildLeaderboardElement(entries, currentNickname);
        if (dom.leaderboardZone) {
            dom.leaderboardZone.innerHTML = "";
            dom.leaderboardZone.appendChild(el);
        } else {
            var existing = dom.finalScreen.querySelector(".leaderboard-container");
            if (existing) existing.remove();
            if (dom.playAgainBtn) {
                dom.finalScreen.insertBefore(el, dom.playAgainBtn);
            } else {
                dom.finalScreen.appendChild(el);
            }
        }
        requestAnimationFrame(function () {
            requestAnimationFrame(function () {
                el.classList.add("is-loaded");
            });
        });
    }

    function renderWelcomeLeaderboard(entries) {
        var existing = dom.welcomeScreen.querySelector(".leaderboard-container");
        if (existing) existing.remove();

        var el = buildLeaderboardElement(entries, loadNickname());
        dom.welcomeScreen.appendChild(el);
        requestAnimationFrame(function () {
            requestAnimationFrame(function () {
                el.classList.add("is-loaded");
            });
        });
    }

    function showExistingLeaderboard() {
        if (!firebaseReady) return;
        loadLeaderboard(function (entries) {
            renderLeaderboard(entries, loadNickname());
        });
    }

    function showWelcomeLeaderboard() {
        if (!firebaseReady) return;
        loadLeaderboard(function (entries) {
            renderWelcomeLeaderboard(entries);
        });
    }

    // =====================
    // Text-to-Speech
    // =====================

    var preferredVoice = null;
    var currentAudio   = null; // currently playing pre-recorded Audio object
    var audioCache     = {};   // preloaded Audio objects keyed by filename

    function initVoices() {
        var voices = window.speechSynthesis.getVoices();
        if (voices.length === 0) return;

        // Prefer high-quality English voices in order of preference
        var preferred = [
            "Google UK English Female",
            "Google UK English Male",
            "Google US English",
            "Samantha",
            "Daniel",
            "Karen",
            "Moira",
        ];

        for (var i = 0; i < preferred.length; i++) {
            for (var j = 0; j < voices.length; j++) {
                if (voices[j].name === preferred[i]) {
                    preferredVoice = voices[j];
                    return;
                }
            }
        }

        // Fallback: any English voice
        for (var k = 0; k < voices.length; k++) {
            if (voices[k].lang && voices[k].lang.indexOf("en") === 0) {
                preferredVoice = voices[k];
                return;
            }
        }
    }

    function playCompletionSound(scorePct) {
        try {
            var ac = new (window.AudioContext || window.webkitAudioContext)();
            var t = ac.currentTime;

            function tone(freq, start, dur, vol, type, detune) {
                var osc = ac.createOscillator();
                var gain = ac.createGain();
                osc.connect(gain);
                gain.connect(ac.destination);
                osc.type = type || "sine";
                osc.frequency.value = freq;
                if (detune) osc.detune.value = detune;
                gain.gain.setValueAtTime(0, start);
                gain.gain.linearRampToValueAtTime(vol || 0.2, start + 0.02);
                gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
                osc.start(start);
                osc.stop(start + dur);
            }

            function sweep(freqFrom, freqTo, start, dur, vol) {
                var osc = ac.createOscillator();
                var gain = ac.createGain();
                osc.connect(gain);
                gain.connect(ac.destination);
                osc.type = "sawtooth";
                osc.frequency.setValueAtTime(freqFrom, start);
                osc.frequency.exponentialRampToValueAtTime(freqTo, start + dur * 0.65);
                gain.gain.setValueAtTime(0, start);
                gain.gain.linearRampToValueAtTime(vol || 0.16, start + 0.02);
                gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
                osc.start(start);
                osc.stop(start + dur);
            }

            if (scorePct >= 100) {
                // 🏆 Perfektní — plný sweep nahoru + dur akord se shimmerem
                sweep(180, 1047, t, 0.28, 0.16);
                tone(1047, t + 0.25, 0.75, 0.17, "sine",   0);
                tone(1319, t + 0.25, 0.75, 0.14, "sine",   0);
                tone(1568, t + 0.25, 0.75, 0.11, "sine",   0);
                tone(1047, t + 0.25, 0.75, 0.08, "sine",  12);
                tone(1568, t + 0.25, 0.75, 0.06, "sine", -10);
            } else if (scorePct >= 60) {
                // 👍 Střední — kratší sweep + dur akord
                sweep(300, 784, t, 0.22, 0.13);
                tone(784,  t + 0.20, 0.55, 0.16, "sine");
                tone(988,  t + 0.20, 0.55, 0.12, "sine");
                tone(1175, t + 0.20, 0.55, 0.09, "sine");
            } else {
                // 😬 Špatný — sestupný sweep + mollový interval
                sweep(600, 220, t, 0.35, 0.14);
                tone(311, t + 0.30, 0.65, 0.15, "sine");
                tone(370, t + 0.30, 0.65, 0.10, "sine");
            }
        } catch (e) { /* Web Audio not available */ }
    }

    // MUSÍ být identické s wordToFilename() v scripts/generate-audio.js
    function wordToAudioFilename(text) {
        return text.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '') + '.wav';
    }

    function preloadAudio() {
        if (!config.audioPath && !config.audioPathMap) return;
        audioCache = {};
        var stored = parseInt(localStorage.getItem('hippo-audio-bust') || '0');
        var hourly = Math.floor(Date.now() / 3600000) * 3600000;
        var bust = '?v=' + Math.max(stored, hourly); // hourly bust, or immediate after admin regen
        config.words.forEach(function (word) {
            var basePath = config.audioPath || (config.audioPathMap && config.audioPathMap[word]);
            if (!basePath) return; // toto slovo nemá audio
            var filename = wordToAudioFilename(word);
            var audio = new Audio(basePath + filename + bust);
            audio.preload = 'auto';
            audioCache[filename] = audio;
        });
    }

    function speakViaTTS(text, slow) {
        window.speechSynthesis.cancel();
        var msg = new SpeechSynthesisUtterance();
        msg.text = text;
        msg.lang = "en-US";
        msg.rate = slow ? 0.2 : 0.85;
        if (preferredVoice) {
            msg.voice = preferredVoice;
        }
        window.speechSynthesis.speak(msg);
    }

    function speak(text, slow) {
        // Zastav případně hrající audio
        if (currentAudio) {
            currentAudio.pause();
            currentAudio.currentTime = 0;
            currentAudio = null;
        }
        window.speechSynthesis.cancel();

        var basePath = config.audioPath || (config.audioPathMap && config.audioPathMap[text]);
        if (!basePath) {
            speakViaTTS(spokenForm(text), slow);
            return;
        }

        // Pre-recorded WAV — pomalé přehrání přes playbackRate
        var filename = wordToAudioFilename(text);
        var audio = audioCache[filename] || new Audio(basePath + filename);
        currentAudio = audio;
        audio.currentTime = 0;
        audio.playbackRate = slow ? 0.65 : 1.0;
        audio.play().catch(function () {
            currentAudio = null;
            speakViaTTS(spokenForm(text), slow); // fallback na TTS
        });
        audio.onended = function () {
            audio.playbackRate = 1.0; // reset pro příští přehrání z cache
            currentAudio = null;
        };
    }

    // =====================
    // Hint System
    // =====================

    function generateHint(correctWord, userInput, attemptNum) {
        var html = "";

        html += correctWord.indexOf("(") !== -1
            ? generateVariantFeedback(correctWord, userInput)
            : generateLetterFeedback(correctWord, userInput);

        html +=
            '<div class="attempts-info">Try again! (' +
            (config.maxAttempts - attemptNum) +
            " attempt" +
            (config.maxAttempts - attemptNum !== 1 ? "s" : "") +
            " left)</div>";

        return html;
    }

    // Compute alignment between two strings using Levenshtein-style DP.
    // Returns an array of operations: { type: "match"|"substitute"|"insert"|"delete", cIdx, iIdx }
    // "match" = same char at aligned positions
    // "substitute" = different char at aligned positions
    // "insert" = extra char in user input (not in correct word)
    // "delete" = missing char in user input (present in correct word)
    function alignStrings(correct, input) {
        var n = correct.length;
        var m = input.length;
        // DP table
        var dp = [];
        for (var i = 0; i <= n; i++) {
            dp[i] = [];
            for (var j = 0; j <= m; j++) {
                if (i === 0) dp[i][j] = j;
                else if (j === 0) dp[i][j] = i;
                else if (correct[i - 1] === input[j - 1])
                    dp[i][j] = dp[i - 1][j - 1];
                else
                    dp[i][j] =
                        1 +
                        Math.min(
                            dp[i - 1][j - 1], // substitute
                            dp[i - 1][j], // delete (missing in input)
                            dp[i][j - 1], // insert (extra in input)
                        );
            }
        }
        // Traceback
        var ops = [];
        var ci = n;
        var ii = m;
        while (ci > 0 || ii > 0) {
            if (
                ci > 0 &&
                ii > 0 &&
                correct[ci - 1] === input[ii - 1] &&
                dp[ci][ii] === dp[ci - 1][ii - 1]
            ) {
                ops.push({ type: "match", cIdx: ci - 1, iIdx: ii - 1 });
                ci--;
                ii--;
            } else if (
                ci > 0 &&
                ii > 0 &&
                dp[ci][ii] === dp[ci - 1][ii - 1] + 1
            ) {
                ops.push({
                    type: "substitute",
                    cIdx: ci - 1,
                    iIdx: ii - 1,
                });
                ci--;
                ii--;
            } else if (ii > 0 && dp[ci][ii] === dp[ci][ii - 1] + 1) {
                ops.push({ type: "insert", iIdx: ii - 1 });
                ii--;
            } else {
                ops.push({ type: "delete", cIdx: ci - 1 });
                ci--;
            }
        }
        ops.reverse();
        return ops;
    }

    function generateLetterFeedback(correct, input) {
        var cNorm = normalize(correct);
        var iNorm = normalize(input || "");
        var ops = alignStrings(cNorm, iNorm);
        var html = '<div class="hint-container">';

        for (var i = 0; i < ops.length; i++) {
            var op = ops[i];
            if (op.type === "match") {
                var ch = correct[op.cIdx] || cNorm[op.cIdx];
                if (cNorm[op.cIdx] === " ") {
                    html += '<span class="hint-letter hint-space"></span>';
                } else {
                    html +=
                        '<span class="hint-letter hint-correct">' +
                        ch +
                        "</span>";
                }
            } else if (op.type === "substitute") {
                if (cNorm[op.cIdx] === " ") {
                    html += '<span class="hint-letter hint-space"></span>';
                } else {
                    html +=
                        '<span class="hint-letter hint-wrong">_</span>';
                }
            } else if (op.type === "delete") {
                // Letter missing from user input
                if (cNorm[op.cIdx] === " ") {
                    html += '<span class="hint-letter hint-space"></span>';
                } else {
                    html +=
                        '<span class="hint-letter hint-wrong">_</span>';
                }
            }
            // "insert" = extra letter in user input — we skip it (show only correct word structure)
        }

        html += "</div>";
        return html;
    }

    // Nápověda pro slova s volitelnými písmeny: vždy ukazuje celý vzor
    // ("favo(u)r"), volitelná políčka jsou čárkovaná. Zelená/červená se
    // počítá proti variantě nejbližší vstupu, ale žádná varianta se nevnucuje.
    function generateVariantFeedback(word, input) {
        var p = parsePattern(word);
        var iNorm = normalize(input || "");
        var best = null, bestOps = null, bestDist = Infinity;
        variantIndices(p).forEach(function (idx) {
            var v = normalize(idx.map(function (i) { return p.chars[i].ch; }).join(""));
            var ops = alignStrings(v, iNorm);
            var dist = ops.filter(function (op) { return op.type !== "match"; }).length;
            if (dist < bestDist) { bestDist = dist; best = idx; bestOps = ops; }
        });

        var status = {}; // index do p.chars → "match" | "miss"
        bestOps.forEach(function (op) {
            if (op.type === "insert") return;
            status[best[op.cIdx]] = op.type === "match" ? "match" : "miss";
        });

        var html = '<div class="hint-container">';
        p.chars.forEach(function (c, i) {
            var opt = c.group !== -1 ? " hint-optional" : "";
            if (c.ch === " ") {
                html += '<span class="hint-letter hint-space"></span>';
            } else if (status[i] === "match") {
                html += '<span class="hint-letter hint-correct' + opt + '">' + c.ch + "</span>";
            } else if (status[i] === "miss") {
                html += '<span class="hint-letter hint-wrong' + opt + '">_</span>';
            } else {
                // volitelné písmeno, které nejbližší varianta nemá
                html += '<span class="hint-letter hint-blank' + opt + '">?</span>';
            }
        });
        html += "</div>";
        html += '<div class="hint-optional-note">Dashed box = optional letter (both spellings are OK)</div>';
        return html;
    }

    // =====================
    // Animations
    // =====================

    var praises = [
        "Fantastic! \uD83C\uDF89",
        "Super! \u2B50",
        "Amazing! \uD83C\uDF1F",
        "Great job! \uD83D\uDCAA",
        "Excellent! \uD83C\uDF8A",
        "Perfect! \u2728",
        "Brilliant! \uD83C\uDFC5",
        "Awesome! \uD83D\uDE80",
        "Wonderful! \uD83D\uDC8E",
        "Spot on! \uD83C\uDFAF",
    ];

    function randomPraise() {
        return praises[Math.floor(Math.random() * praises.length)];
    }

    function createConfetti(count) {
        var colors = [
            "#f1c40f",
            "#e74c3c",
            "#27ae60",
            "#3498db",
            "#9b59b6",
            "#e67e22",
        ];
        var n = count || 30;
        for (var i = 0; i < n; i++) {
            var piece = document.createElement("div");
            piece.style.cssText =
                "position:fixed;width:10px;height:10px;border-radius:2px;" +
                "pointer-events:none;z-index:9999;" +
                "left:" +
                Math.random() * 100 +
                "vw;" +
                "top:-10px;" +
                "background:" +
                colors[Math.floor(Math.random() * colors.length)] +
                ";" +
                "animation:confettiFall " +
                (2 + Math.random()) +
                "s ease-out forwards;" +
                "animation-delay:" +
                Math.random() * 0.3 +
                "s;";
            document.body.appendChild(piece);
            (function (el) {
                setTimeout(function () {
                    el.remove();
                }, 3500);
            })(piece);
        }
    }

    function showStreakBonus(count) {
        var el = document.createElement("div");
        el.textContent = "\uD83D\uDD25 " + count + "x Streak!";
        el.style.cssText =
            "position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);" +
            "font-size:2.5rem;font-weight:bold;color:#f1c40f;" +
            "text-shadow:0 0 20px rgba(241,196,15,0.8);" +
            "z-index:9999;pointer-events:none;" +
            "animation:streakPop 1s ease-out forwards;";
        document.body.appendChild(el);
        setTimeout(function () {
            el.remove();
        }, 1200);
    }

    function showMasteredPopup() {
        var el = document.createElement("div");
        el.textContent = "\uD83C\uDF93 Mastered!";
        el.style.cssText =
            "position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);" +
            "font-size:2.8rem;font-weight:bold;color:#27ae60;" +
            "text-shadow:0 0 25px rgba(39,174,96,0.8);" +
            "z-index:9999;pointer-events:none;" +
            "animation:masteredPop 1.5s ease-out forwards;";
        document.body.appendChild(el);
        createConfetti(50);
        setTimeout(function () {
            el.remove();
        }, 1600);
    }

    // =====================
    // Utility
    // =====================

    function normalize(str) {
        return str
            .trim()
            .toLowerCase()
            .replace(/[\u2018\u2019\u0060\u2032]/g, "'");
    }

    // Volitelná písmena v závorkách: "favo(u)r" → písmena s číslem skupiny (-1 = povinné)
    function parsePattern(word) {
        var chars = [], group = -1, groups = 0;
        for (var i = 0; i < word.length; i++) {
            var c = word[i];
            if (c === "(") { group = groups++; continue; }
            if (c === ")") { group = -1; continue; }
            chars.push({ ch: c, group: group });
        }
        return { chars: chars, groups: groups };
    }

    // Každá varianta = pole indexů do pattern.chars; první obsahuje všechna volitelná písmena
    function variantIndices(pattern) {
        var out = [];
        for (var mask = 0; mask < (1 << pattern.groups); mask++) {
            var idx = [];
            pattern.chars.forEach(function (c, i) {
                if (c.group === -1 || !(mask & (1 << c.group))) idx.push(i);
            });
            out.push(idx);
        }
        return out;
    }

    // "favo(u)r" → ["favour", "favor"]
    function expandVariants(word) {
        var p = parsePattern(word);
        return variantIndices(p).map(function (idx) {
            return idx.map(function (i) { return p.chars[i].ch; }).join("");
        });
    }

    // Tvar pro výslovnost (TTS) — bez závorek
    function spokenForm(word) {
        return expandVariants(word)[0];
    }

    function matchesWord(word, input) {
        var norm = normalize(input);
        return expandVariants(word).some(function (v) {
            return normalize(v) === norm;
        });
    }


    // Pick N words for a round: mistakes first, then unseen, then already-seen-clean.
    function selectWordsForRound(wordList) {
        if (config.wordsPerRound <= 0 || wordList.length <= config.wordsPerRound) {
            return shuffle(wordList);
        }
        var mistakes = getMistakeWords().filter(function (w) {
            return wordList.indexOf(w) !== -1;
        });
        var mistakeSet = {};
        mistakes.forEach(function (w) { mistakeSet[w.toLowerCase()] = true; });

        // Split non-mistakes into unseen vs already-seen-clean (only used when showProgress=true)
        var seenData = config.showProgress ? loadSeen() : {};
        var unseenClean = [], seenClean = [];
        wordList.forEach(function (w) {
            if (mistakeSet[w.toLowerCase()]) return;
            if (seenData[w.toLowerCase()]) {
                seenClean.push(w);
            } else {
                unseenClean.push(w);
            }
        });

        var chosen = shuffle(mistakes).slice(0, config.wordsPerRound);
        var remaining = config.wordsPerRound - chosen.length;
        if (remaining > 0) {
            var fromUnseen = shuffle(unseenClean).slice(0, remaining);
            chosen = chosen.concat(fromUnseen);
            remaining -= fromUnseen.length;
        }
        if (remaining > 0) {
            chosen = chosen.concat(shuffle(seenClean).slice(0, remaining));
        }
        return shuffle(chosen);
    }

    function shuffle(array) {
        var arr = array.slice();
        for (var i = arr.length - 1; i > 0; i--) {
            var j = Math.floor(Math.random() * (i + 1));
            var tmp = arr[i];
            arr[i] = arr[j];
            arr[j] = tmp;
        }
        return arr;
    }

    function show(el) {
        if (el) el.classList.remove("hidden");
    }
    function hide(el) {
        if (el) el.classList.add("hidden");
    }

    // =====================
    // Back Link
    // =====================

    function updateBackLink(deep) {
        if (!dom.backLink) return;
        if (deep) {
            dom.backLink.textContent = '\u2190 Back to set';
            dom.backLink.removeAttribute('href');
            dom.backLink.style.cursor = 'pointer';
            dom.backLink.onclick = function (e) {
                e.preventDefault();
                hide(dom.gameZone);
                hide(dom.finalScreen);
                show(dom.welcomeScreen);
                setupWelcomeScreen();
                showWelcomeLeaderboard();
                updateBackLink(false);
            };
        } else {
            dom.backLink.textContent = '\u2190 Home';
            dom.backLink.href = '../../../';
            dom.backLink.onclick = null;
        }
    }

    // =====================
    // Game Flow
    // =====================

    function startGame(wordList, mode) {
        state.currentWords = (mode === "all" && config.wordsPerRound > 0)
            ? selectWordsForRound(wordList)
            : shuffle(wordList);
        // Mark words as seen (only in "all" mode — not during Practice Mistakes)
        if (mode === "all") markWordsAsSeen(state.currentWords);
        state.currentIndex = 0;
        state.score = 0;
        state.streak = 0;
        state.bestStreak = 0;
        state.totalAttempts = 0;
        state.wrongAttempts = 0;
        state.sessionMistakes = [];
        state.mode = mode || "all";

        hide(dom.welcomeScreen);
        hide(dom.finalScreen);
        show(dom.gameZone);
        updateBackLink(true);
        loadWord();
    }

    function loadWord() {
        state.attempt = 0;
        state.isReviewingError = false;
        state.firstAttemptWrong = false;

        if (state.currentIndex >= state.currentWords.length) {
            showFinal();
            return;
        }

        dom.userInput.value = "";
        dom.userInput.readOnly = false;
        dom.userInput.focus();
        dom.feedback.innerHTML = "";
        show(dom.submitBtn);
        hide(dom.nextBtn);
        updateScoreBar();
        updateProgressBar();

        var currentWord = state.currentWords[state.currentIndex];
        if (dom.translationDisplay) {
            var translation = config.translations[currentWord.toLowerCase()];
            dom.translationDisplay.textContent = translation || "";
        }

        speak(currentWord, false);
    }

    function checkWord() {
        if (dom.userInput.readOnly) return;
        var input = normalize(dom.userInput.value);
        if (input === "") return;

        state.attempt++;
        state.totalAttempts++;

        var isCorrect = matchesWord(state.currentWords[state.currentIndex], input);
        if (!isCorrect) state.wrongAttempts++;

        if (isCorrect) {
            // CORRECT
            dom.userInput.readOnly = true;
            hide(dom.submitBtn);

            if (state.attempt === 1) {
                // First attempt correct
                state.score++;
                state.streak++;
                if (state.streak > state.bestStreak)
                    state.bestStreak = state.streak;

                var mastered = recordCorrectFirstAttempt(
                    state.currentWords[state.currentIndex],
                );
                createConfetti();

                if (mastered) {
                    showMasteredPopup();
                    dom.feedback.innerHTML =
                        '<div class="correct">' + randomPraise() + " Mastered!</div>";
                } else {
                    dom.feedback.innerHTML =
                        '<div class="correct">' + randomPraise() + "</div>";
                }

                if (state.streak >= 3) {
                    showStreakBonus(state.streak);
                }
            } else {
                // Correct on retry — still counts as a mistake for session display
                var retryWord = state.currentWords[state.currentIndex];
                if (state.sessionMistakes.indexOf(retryWord) === -1) {
                    state.sessionMistakes.push(retryWord);
                }
                recordCorrectRetry(retryWord);
                state.streak = 0;
                dom.feedback.innerHTML =
                    '<div class="correct">Correct! (on retry)</div>';
            }

            updateScoreBar();
            setTimeout(function () {
                state.currentIndex++;
                loadWord();
            }, 900);
        } else if (state.attempt >= config.maxAttempts) {
            // MAX ATTEMPTS - reveal answer
            dom.userInput.readOnly = true;
            hide(dom.submitBtn);
            state.streak = 0;
            state.isReviewingError = true;

            var word = state.currentWords[state.currentIndex];
            if (state.sessionMistakes.indexOf(word) === -1) {
                state.sessionMistakes.push(word);
            }
            recordWrong(word);

            dom.feedback.innerHTML =
                '<div class="wrong-box">The correct answer is:<br>' +
                '<strong class="correct-answer-text">' +
                word +
                "</strong></div>";
            show(dom.nextBtn);
            setTimeout(function () {
                speak(word, false);
                dom.nextBtn.focus();
            }, 50);
            updateScoreBar();
        } else {
            // WRONG but attempts remain
            state.firstAttemptWrong = true;
            dom.feedback.innerHTML = generateHint(
                state.currentWords[state.currentIndex],
                dom.userInput.value,
                state.attempt,
            );
            dom.userInput.value = "";
            speak(state.currentWords[state.currentIndex], true);
            dom.userInput.focus();
            updateScoreBar();
        }
    }

    function nextStep() {
        state.currentIndex++;
        loadWord();
    }

    function showFinal() {
        hide(dom.gameZone);
        show(dom.finalScreen);
        updateBackLink(true);
        var scorePct = state.currentWords.length > 0
            ? Math.round(state.score / state.currentWords.length * 100)
            : 0;
        playCompletionSound(scorePct);

        // Remove leftover save panel from a previous All Words game
        var existingPanel = document.getElementById("save-score-panel");
        if (existingPanel) existingPanel.remove();

        var total = state.currentWords.length;
        var text = "Score: " + state.score + " of " + total;
        if (!config.showProgress && state.bestStreak >= 3) {
            text += " | Best streak: " + state.bestStreak + " \uD83D\uDD25";
        }
        dom.finalScore.textContent = text;

        // Progress bar for tournament (replaces plain-text note)
        if (config.showProgress) {
            var existingProgress = dom.finalScreen.querySelector(".tournament-progress");
            if (existingProgress) existingProgress.remove();
            var tracker = buildProgressTracker();
            dom.finalScore.insertAdjacentElement("afterend", tracker);
        }

        if (state.sessionMistakes.length > 0) {
            show(dom.mistakesContainer);
            dom.mistakesDisplay.innerHTML = state.sessionMistakes
                .map(function (m) {
                    return "<li>" + m + "</li>";
                })
                .join("");
        } else {
            hide(dom.mistakesContainer);
            // Perfect score celebration
            for (var i = 0; i < 5; i++) {
                (function (idx) {
                    setTimeout(createConfetti, idx * 200);
                })(i);
            }
        }

        // Show/hide retry mistakes based on whether localStorage has mistakes
        var allMistakes = getMistakeWords();
        if (allMistakes.length > 0 && dom.retryMistakesBtn) {
            show(dom.retryMistakesBtn);
            dom.retryMistakesBtn.textContent =
                "Practice Mistakes (" + allMistakes.length + ")";
        } else if (dom.retryMistakesBtn) {
            hide(dom.retryMistakesBtn);
        }

        // Leaderboard (only for normal game, not Practice Mistakes)
        if (state.mode === "all") {
            if (config.showProgress) {
                renderMasteryPanel();
            } else {
                renderSavePanel();
            }
        }
    }

    function updateScoreBar() {
        var mistakes = state.wrongAttempts;
        var pct = Math.round(state.score / state.currentWords.length * 100);
        var parts = [
            "Word: " +
                (state.currentIndex + 1) +
                " / " +
                state.currentWords.length,
            "Score: " + pct + "%",
        ];
        if (mistakes > 0) {
            parts.push("\u274C " + mistakes);
        }
        if (state.streak >= 2) {
            parts.push("\uD83D\uDD25 " + state.streak);
        }
        dom.scoreBar.textContent = parts.join("  |  ");
    }

    function updateProgressBar() {
        if (dom.progressFill) {
            var pct =
                (state.currentIndex / state.currentWords.length) * 100;
            dom.progressFill.style.width = pct + "%";
        }
    }

    // =====================
    // Welcome Screen
    // =====================

    function buildProgressTracker() {
        var total = config.words.length;
        var seenData = loadSeen();
        var mistakeData = loadMistakes();
        var mastered = 0, learning = 0, notSeen = 0;
        config.words.forEach(function (w) {
            var key = w.toLowerCase();
            if (!seenData[key]) {
                notSeen++;
            } else if (mistakeData[key]) {
                learning++;
            } else {
                mastered++;
            }
        });
        var masteredPct = (mastered / total) * 100;
        var learningPct = (learning / total) * 100;

        var el = document.createElement("div");
        el.className = "tournament-progress";
        el.innerHTML =
            '<div class="tp-bar">' +
                '<div class="tp-seg tp-mastered" style="width:' + masteredPct + '%"></div>' +
                '<div class="tp-seg tp-learning" style="width:' + learningPct + '%"></div>' +
            '</div>' +
            '<div class="tp-stats">' +
                '<span class="tp-stat tp-stat-mastered">\u2705\u00A0' + mastered + ' mastered</span>' +
                '<span class="tp-stat tp-stat-learning">\uD83D\uDD04\u00A0' + learning + ' learning</span>' +
                '<span class="tp-stat tp-stat-notseen">\uD83D\uDE48\u00A0' + notSeen + ' not seen</span>' +
            '</div>';
        return el;
    }

    function renderWordCards() {
        if (!dom.wordCardsGrid) return;
        dom.wordCardsGrid.innerHTML = "";
        config.words.forEach(function (word) {
            var translation = config.translations[word.toLowerCase()];
            var card = document.createElement("div");
            card.className = "word-card";
            var speakerEl = document.createElement("div");
            speakerEl.className = "word-card-speaker";
            speakerEl.textContent = "\uD83D\uDD0A";
            var textEl = document.createElement("div");
            textEl.className = "word-card-text";
            var enEl = document.createElement("div");
            enEl.className = "word-card-en";
            enEl.textContent = word;
            var csEl = document.createElement("div");
            csEl.className = "word-card-cs";
            csEl.textContent = translation || "";
            textEl.appendChild(enEl);
            textEl.appendChild(csEl);
            card.appendChild(speakerEl);
            card.appendChild(textEl);
            card.addEventListener("click", function () {
                speak(word, false);
            });
            dom.wordCardsGrid.appendChild(card);
        });
    }

    function initWordList() {
        if (!dom.wordCardsGrid || !dom.headerDesc) return;
        if (!config.translations || Object.keys(config.translations).length === 0) return;
        if (dom.headerDesc.dataset.wordListInit) return;
        dom.headerDesc.dataset.wordListInit = "1";

        // Hide subtitle — cards replace it
        dom.headerDesc.style.display = "none";

        // Show grid and render cards
        dom.wordCardsGrid.classList.remove("hidden");
        renderWordCards();

        // Less than 3 rows (≤4 cards) — no need to collapse
        if (dom.wordCardsGrid.children.length <= 4) return;

        // Wrap grid in collapsible wrapper
        var wrapper = document.createElement("div");
        wrapper.id = "word-preview-wrapper";
        dom.wordCardsGrid.parentNode.insertBefore(wrapper, dom.wordCardsGrid);
        wrapper.appendChild(dom.wordCardsGrid);

        // After layout is painted, measure 2-row height and add fade
        requestAnimationFrame(function () {
            var cards = dom.wordCardsGrid.children;
            // card index 4 = first card of row 3 (2 columns × 2 rows = 4 cards)
            var row3First = cards[4];
            if (!row3First) return;

            wrapper.style.maxHeight = row3First.offsetTop + "px";

            var fade = document.createElement("div");
            fade.id = "word-preview-fade";

            var showAllBtn = document.createElement("button");
            showAllBtn.id = "word-preview-show-all";
            showAllBtn.textContent = "Show all";
            showAllBtn.addEventListener("click", function () {
                // Animate to full height, then remove constraint
                wrapper.style.maxHeight = wrapper.scrollHeight + "px";
                fade.remove();
                setTimeout(function () {
                    wrapper.style.maxHeight = "none";
                    wrapper.style.overflow = "visible";
                }, 350);
            });

            fade.appendChild(showAllBtn);
            wrapper.appendChild(fade);
        });
    }

    function setupWelcomeScreen() {
        if (dom.setCover) {
            if (config.cover) {
                dom.setCover.innerHTML = '<img src="' + config.cover + '" alt="' + config.title + '">';
                dom.setCover.classList.remove('hidden');
                if (dom.headerIcon) dom.headerIcon.style.display = 'none';
            } else {
                dom.setCover.classList.add('hidden');
                if (dom.headerIcon) dom.headerIcon.style.display = '';
            }
        }
        if (dom.headerIcon && !config.cover) dom.headerIcon.textContent = config.icon;
        if (dom.headerTitle) dom.headerTitle.textContent = config.title;
        if (dom.headerDesc) {
            // Note: textContent preserves CSS classes (word-list-toggle, expanded).
            // initWordList() runs once (guarded by dataset.wordListInit) and must NOT be re-called here.
            dom.headerDesc.textContent = config.description;
        }

        var mistakeWords = getMistakeWords();
        if (mistakeWords.length > 0) {
            // Show mode selection
            if (dom.startAllBtn) {
                if (config.showProgress && config.wordsPerRound > 0) {
                    dom.startAllBtn.textContent = "Practice " + config.wordsPerRound + " words (mistakes first) \u2192";
                } else {
                    dom.startAllBtn.textContent = config.wordsPerRound > 0
                        ? "All Words (" + config.wordsPerRound + " per round)"
                        : "Play";
                }
            }
            if (dom.startMistakesBtn) {
                dom.startMistakesBtn.textContent = "Practice Mistakes";
            }
            if (dom.mistakePills) {
                dom.mistakePills.innerHTML =
                    '<div class="pill-container">' +
                    mistakeWords
                        .map(function (w) {
                            return '<span class="pill">' + w + "</span>";
                        })
                        .join("") +
                    "</div>";
            }
            if (dom.mistakesGroup) show(dom.mistakesGroup);
        } else {
            if (dom.startAllBtn) {
                if (config.showProgress && config.wordsPerRound > 0) {
                    dom.startAllBtn.textContent = "Practice " + config.wordsPerRound + " words \u2192";
                } else {
                    dom.startAllBtn.textContent = config.wordsPerRound > 0
                        ? "START (" + config.wordsPerRound + " words)"
                        : "Play";
                }
            }
            if (dom.mistakesGroup) hide(dom.mistakesGroup);
        }

        // Tournament progress tracker (opt-in)
        if (config.showProgress) {
            var existing = dom.welcomeScreen.querySelector(".tournament-progress");
            if (existing) existing.remove();
            dom.welcomeScreen.insertBefore(buildProgressTracker(), dom.startAllBtn);
        }
    }

    // =====================
    // Event Binding
    // =====================

    function bindEvents() {
        dom.startAllBtn.addEventListener("click", function () {
            startGame(config.words, "all");
        });

        if (dom.startMistakesBtn) {
            dom.startMistakesBtn.addEventListener("click", function () {
                var mistakeWords = getMistakeWords();
                if (mistakeWords.length > 0) {
                    startGame(mistakeWords, "mistakes");
                }
            });
        }

        dom.audioBtn.addEventListener("click", function () {
            speak(state.currentWords[state.currentIndex], false);
            dom.userInput.focus();
        });

        if (dom.slowBtn) {
            dom.slowBtn.addEventListener("click", function () {
                speak(state.currentWords[state.currentIndex], true);
                dom.userInput.focus();
            });
        }

        dom.submitBtn.addEventListener("click", checkWord);

        dom.nextBtn.addEventListener("click", nextStep);

        if (dom.retryMistakesBtn) {
            dom.retryMistakesBtn.addEventListener("click", function () {
                var allMistakes = getMistakeWords();
                if (allMistakes.length > 0) {
                    startGame(allMistakes, "mistakes");
                }
            });
        }

        if (dom.playAgainBtn) {
            dom.playAgainBtn.addEventListener("click", function () {
                hide(dom.finalScreen);
                show(dom.welcomeScreen);
                setupWelcomeScreen();
                showWelcomeLeaderboard();
                updateBackLink(false);
            });
        }

        dom.userInput.addEventListener("keydown", function (e) {
            if (e.key === "Enter") {
                if (state.isReviewingError) {
                    nextStep();
                } else {
                    checkWord();
                }
            }
        });
    }

    // =====================
    // Public API
    // =====================

    return {
        init: function (userConfig) {
            for (var key in userConfig) {
                if (userConfig.hasOwnProperty(key)) {
                    config[key] = userConfig[key];
                }
            }
            cacheDom();
            preloadAudio();
            // Initialize TTS voices (may load async)
            initVoices();
            if (window.speechSynthesis.onvoiceschanged !== undefined) {
                window.speechSynthesis.onvoiceschanged = initVoices;
            }
            setupWelcomeScreen();
            initWordList();
            bindEvents();
            // Load Firebase SDK in background for leaderboard
            loadFirebaseSDK(function () {
                showWelcomeLeaderboard();
            });
        },
    };
})();
