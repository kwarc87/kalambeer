var SCORES_API_URL = 'https://jakubkwarcinski.pl/kalambeer/backend/scores.php';
var RECAPTCHA_SITE_KEY = '6LeLpWstAAAAANPJGtw_ADcDaLsnTk13evyQip86';
var currentNick = '';
var currentScore = 0;
var currentMaxScore = 0;

function validateNick(nick) {
    nick = nick.trim();
    if (!nick.length) return 'Nick nie może być pusty.';
    if (nick.length < 3) return 'Nick musi mieć co najmniej 3 znaki.';
    if (nick.length > 30) return 'Nick może mieć maksymalnie 30 znaków.';
    if (!/^[a-zA-Z0-9\u00C0-\u024F _-]+$/.test(nick)) return 'Nick może zawierać tylko litery, cyfry, spacje, - i _.';
    return null;
}

function buildLeaderboardRows(scores, highlightId) {
    if (!scores || !scores.length) {
        return '<tr><td colspan="5" class="text-center">Brak wyników — bądź pierwszy!</td></tr>';
    }
    return scores.map(function(row, i) {
        var trClass = (highlightId && parseInt(row.id) === highlightId) ? ' class="lb-highlight"' : '';
        return '<tr' + trClass + '><td>' + (i + 1) + '</td>' +
            '<td>' + $('<span>').text(row.nickname).html() + '</td>' +
            '<td><strong>' + parseFloat(row.percent_score).toFixed(2) + '%</strong></td>' +
            '<td>' + row.score + ' / ' + row.max_score + '</td>' +
            '<td>' + row.date + '</td></tr>';
    }).join('');
}

function loadLeaderboard(highlightId) {
    fetch(SCORES_API_URL)
        .then(function(r) { return r.json(); })
        .then(function(data) {
            var rows = buildLeaderboardRows(data.scores, highlightId);
            $('#results-lb-body, #page-lb-body').html(rows);
            $('.leaderboard-loading').hide();
            $('.leaderboard-table').show();
        })
        .catch(function() {
            $('.leaderboard-loading').text('Nie udało się załadować tablicy wyników.');
        });
}

function saveScore(nickname, score, maxScore) {
    $('#save-score-status').removeClass('alert-success alert-danger').addClass('alert alert-info').text('Zapisywanie wyniku...').show();
    grecaptcha.ready(function() {
        grecaptcha.execute(RECAPTCHA_SITE_KEY, { action: 'submit_score' }).then(function(token) {
            fetch(SCORES_API_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ nickname: nickname, score: score, max_score: maxScore, recaptchaToken: token })
            })
            .then(function(r) { return r.json(); })
            .then(function(data) {
                if (data.message) {
                    $('#save-score-status').removeClass('alert-info alert-danger').addClass('alert alert-success').text('Wynik zapisany!');
                    loadLeaderboard(data.id || null);
                } else {
                    $('#save-score-status').removeClass('alert-info alert-success').addClass('alert alert-danger').text(data.error || 'Nie udało się zapisać wyniku.');
                }
            })
            .catch(function() {
                $('#save-score-status').removeClass('alert-info alert-success').addClass('alert alert-danger').text('Błąd połączenia z serwerem.');
            });
        });
    });
}

function restartGame() {
    $('#all-words-container, #results-leaderboard').hide();
    $('#map').html('').show();
    $('#control-start').hide();
    $('#map').kalambeer('init');
}

var newBoardConfirmTimer = null;

function resetNewBoardButton() {
    clearTimeout(newBoardConfirmTimer);
    newBoardConfirmTimer = null;
    $('#btn-new-board').removeClass('is-confirming').find('.btn-label').text('Nowa plansza');
}

function setPlaying(isPlaying) {
    $('#view-game').toggleClass('is-playing', isPlaying);
    resetNewBoardButton();
}

function startGame(dictChoice) {
    $('#dict-choice').hide();
    $('#game-loader').show();
    $('#loader-desc').show();

    $('#map').kalambeer({
        mode: dictChoice,
        dictionaryFullPath: 'data/dict_tree_' + dictChoice + '_compressed',
        loadCallback: function() {
            $('#game-loader, #loader-desc').hide();
            $('#map').kalambeer('init');
        },
        errorCallback: function(e) {
            $('#game-loader, #loader-desc').hide();
            $('#dict-choice').show();
            $('#messages').text('Nie udało się załadować słownika. Odśwież stronę i spróbuj ponownie.').show();
        },
        initCallback: function() {
            $('#results1, #results2, #messages, #results-leaderboard, #game-loader').hide();
            $('#map').removeClass('map-results');
            $('#progress').show();
            $('#all-words-list').text('');
            $('#save-score-status').hide();
            // Clear any leftover highlight from a previous game's successful save
            $('#results-lb-body tr, #page-lb-body tr').removeClass('lb-highlight');
            setPlaying(true);
        },
        endCallback: function(allWords, foundWords) {
            setPlaying(false);
            $('#legend-found-count').text(foundWords.length);
            $('#legend-missed-count').text(allWords.length - foundWords.length);
            currentMaxScore = parseInt($('#max-score').text());
            currentScore = parseInt($('#score').text());
            $('#percent-score').html(((currentScore / currentMaxScore) * 100).toFixed(2) + '%');
            $('#map').addClass('map-results');
            $('#control-start').hide();
            $('#results1, #results2, #all-words-container, #results-leaderboard').show();
            saveScore(currentNick, currentScore, currentMaxScore);
        }
    });
}

$(document).ready(function() {
    loadLeaderboard();

    $('#nickname-input').on('input', function() {
        var error = validateNick($(this).val().trim());
        if (error) {
            $('#nick-error').text(error).show();
            $('#btn-play').prop('disabled', true);
        } else {
            $('#nick-error').hide();
            $('#btn-play').prop('disabled', false);
        }
    });

    $('#btn-play').on('click', function(e) {
        e.preventDefault();
        var nick = $('#nickname-input').val().trim();
        var error = validateNick(nick);
        if (error) { $('#nick-error').text(error).show(); $('#nickname-input').focus(); return; }
        $('#nick-error').hide();
        currentNick = nick;
        try { localStorage.setItem('kalambeer_nick', nick); } catch(ex) {}
        var dictChoice = $('#dict-select').val();
        startGame(dictChoice);
    });

    $('#nickname-input').on('keypress', function(e) {
        if (e.key === 'Enter') $('#btn-play').trigger('click');
    });

    try {
        var savedNick = localStorage.getItem('kalambeer_nick');
        if (savedNick) {
            $('#nickname-input').val(savedNick).trigger('input');
        }
    } catch(ex) {}

    $('#btn-leaderboard').on('click', function() {
        $('.leaderboard-loading').show();
        $('.leaderboard-table').hide();
        loadLeaderboard();
        $('#view-game').hide();
        $('#view-leaderboard').show();
    });

    $('.btn-back').on('click', function() {
        $('#view-leaderboard').hide();
        $('#view-game').show();
    });

    $(document).on('click', '.btn-restart', function(e) {
        e.preventDefault();
        restartGame();
    });

    // Two-step confirmation (only when words were already found) instead of a modal
    $('#btn-new-board').on('click', function() {
        var $btn = $(this);
        var hasProgress = $('#found-words').text().trim().length > 0;
        if (hasProgress && !$btn.hasClass('is-confirming')) {
            $btn.addClass('is-confirming').find('.btn-label').text('Na pewno? Kliknij ponownie');
            newBoardConfirmTimer = setTimeout(resetNewBoardButton, 3000);
            return;
        }
        resetNewBoardButton();
        restartGame();
    });
});