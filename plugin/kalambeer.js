(function (document) { 'use strict';

    //constructor
    const kalambeerObj =  function(element, options) {
        const plugin = this;
        plugin.settings = $.extend({}, settings.defaults, options);
        plugin.$element = $(element);
        plugin.lettersProbabilityBasic = {};
        plugin.lettersProbabilityFull = {};
        plugin.baseWord = '';
        plugin.dictTree = {};
        plugin.map = [];
        plugin.cells = new Array(plugin.settings.width*plugin.settings.height);
        plugin.cellsMatrix = [];
        plugin.existingWords = [];
        plugin.existingWordsSet = new Set();
        plugin.possibleCoordinates = [{x:  1, y:  1}, {x: -1, y:  0}, {x: -1, y:  1}, {x:  0, y: -1}, {x: -1, y: -1}, {x:  0, y:  1}, {x:  1, y: -1}, {x:  1, y:  0}];
        plugin.userCurrentWord = '';
        plugin.userCurrentWordPosition = [];
        plugin.userWords = [];
        plugin.userWordsSet = new Set();
        plugin.score = 0;
        plugin.maxScore = 0;
        plugin.canvasMap = plugin.$element[0].getContext('2d');
        plugin.cellsAccessMatrix = [];
        plugin.wordsPaths = {};
        plugin.time = 0;
        plugin.counter = false;
        plugin.wordPathLastTime = 0;
        plugin.wordPathAccumulatedTime = 0;
        plugin.wordPathIsDrawing = false;
        plugin.wordPathGlobalCounter = 0;
        plugin.checkWordTimeout = null;
        plugin.wordPathExtended = [];
        plugin._boundDrawWordPath = plugin.drawWordPath.bind(plugin);
    };

    //helper functions
    const randomIntFromInterval = function(min,max) {
        return Math.floor(Math.random()*(max-min+1)+min);
    };

    const formatTime = function(string, pad, length) {
        return (new Array(length+1).join(pad)+string).slice(-length);
    };

    const roundRect = function(ctx, x, y, width, height, radius, fill, stroke) {
        if (typeof stroke == 'undefined') {
            stroke = true;
        }
        if (typeof radius === 'undefined') {
            radius = 5;
        }
        if (typeof radius === 'number') {
            radius = {tl: radius, tr: radius, br: radius, bl: radius};
        } else {
            const defaultRadius = {tl: 0, tr: 0, br: 0, bl: 0};
            for (let side in defaultRadius) {
                radius[side] = radius[side] || defaultRadius[side];
            }
        }
        ctx.beginPath();
        if (fill) {
            ctx.fillStyle = fill;
        }
        if (stroke) {
            ctx.strokeStyle = stroke;
        }
        ctx.moveTo(x + radius.tl, y);
        ctx.lineTo(x + width - radius.tr, y);
        ctx.quadraticCurveTo(x + width, y, x + width, y + radius.tr);
        ctx.lineTo(x + width, y + height - radius.br);
        ctx.quadraticCurveTo(x + width, y + height, x + width - radius.br, y + height);
        ctx.lineTo(x + radius.bl, y + height);
        ctx.quadraticCurveTo(x, y + height, x, y + height - radius.bl);
        ctx.lineTo(x, y + radius.tl);
        ctx.quadraticCurveTo(x, y, x + radius.tl, y);
        ctx.closePath();
        if (fill) {
            ctx.fill();
        }
        if (stroke) {
            ctx.stroke();
        }
    };

    //methods
    kalambeerObj.prototype = {
        load: function() {
            const plugin = this;
            const dictPromise = new Promise(function(resolve, reject) {
                const xhr = new XMLHttpRequest();
                xhr.open('get', plugin.settings.dictionaryFullPath, true);
                xhr.responseType = 'arraybuffer';
                xhr.onload = function() {
                    if (xhr.status !== 200) { reject(new Error('Dictionary load error: HTTP ' + xhr.status)); return; }
                    resolve(xhr.response);
                };
                xhr.onerror = function() { reject(new Error('Network error while loading dictionary.')); };
                xhr.send();
            });
            const fetchJson = function(path) {
                return fetch(path).then(function(r) {
                    if (!r.ok) throw new Error('Probability load error: HTTP ' + r.status + ' (' + path + ')');
                    return r.json();
                });
            };
            Promise.all([
                dictPromise,
                fetchJson(plugin.settings.probabilityBasicPath),
                fetchJson(plugin.settings.probabilityFullPath)
            ]).then(function(results) {
                plugin.lettersProbabilityBasic = results[1];
                plugin.lettersProbabilityFull = results[2];
                plugin.prepareData(results[0]);
            }).catch(function(e) {
                plugin.settings.errorCallback(e);
            });
        },
        prepareData: function(data) {
            const plugin = this;
            try {
                const decoder = new TextDecoder();
                const uncompressedData = pako.inflate(new Uint8Array(data));
                const jsonString = decoder.decode(uncompressedData);
                plugin.dictTree = JSON.parse(jsonString);
                plugin.settings.loadCallback();
            } catch(e) {
                plugin.settings.errorCallback(new Error('Dictionary parse error: ' + e.message));
            }
        },
        init: function() {
            const plugin = this;
            plugin.settings.initCallback();
            plugin.clearFields();
            plugin.baseWord = plugin.randomBaseWordFromDictionaryTree();
            plugin.createMap();
            plugin.fillMapWithBaseWord();
            plugin.fillMapWithRandomLetters();
            plugin.createMapCanvas();
            plugin.drawNewMap();
            plugin.fillCells();
            plugin.setProximity();
            plugin.findWordInMatrix();
            plugin.bindMouseEvents();
            plugin.calculateMaxScore();
            plugin.startCounter();
        },
        randomBaseWordFromDictionaryTree: function() {
            const plugin = this;
            const wordMinLength = plugin.settings.baseWordLengthMin;
            const wordMaxLength = plugin.settings.baseWordLengthMax;
            const maxAttempts = 1000;
            for (let attempt = 0; attempt < maxAttempts; attempt++) {
                let node = plugin.dictTree;
                let word = '';
                let wordLength = randomIntFromInterval(wordMinLength, wordMaxLength);
                for (let i = 0; i < wordMaxLength; i++) {
                    const letter = plugin.randomLetterForBaseWordFromDictionaryTree(node);
                    if(letter) {
                        word += letter;
                        node = node[letter];
                        if(word.length >= wordLength && node._ === 1) {
                            return word;
                        }
                    } else {
                        break;
                    }
                }
            }
            throw new Error('Failed to generate base word after ' + maxAttempts + ' attempts. Check dictionary configuration and length settings.');
        },
        //this method get random letter for base word respecting wages from optimized dictionary
        randomLetterForBaseWordFromDictionaryTree: function(node) {
            const plugin = this;
            const lettersArray = [];
            const probabilityArray = [];
            for (const key in node) {
                if (key === '_' || key === '$') continue;
                lettersArray.push(key);
                probabilityArray.push(node[key]['$'] || 1);
            }
            if(!lettersArray.length) {
                return false;
            }
            return plugin.rouletteRandom(lettersArray, probabilityArray);
        },
        randomLetter: function() {
            const plugin = this;
            const lettersProbabilityData = (plugin.settings.mode === 'basic') ? plugin.lettersProbabilityBasic : plugin.lettersProbabilityFull;
            let probabilityArray = Object.values(lettersProbabilityData);
            const lettersArray = Object.keys(lettersProbabilityData);
            return plugin.rouletteRandom(lettersArray, probabilityArray);
        },
        rouletteRandom: function(lettersArray, probabilityArray) {
            if(lettersArray.length === 1) {
                return lettersArray[0];
            }
            const sum = probabilityArray.reduce((acc, item) => acc + item);
            if(sum === 0) {
                return lettersArray[Math.floor(Math.random() * lettersArray.length)];
            }
            const reducer = (acc, curr, i) => {
                const value = i > 0 ? curr + acc[i-1] : curr;
                acc.push(value);
                return acc;
            };
            probabilityArray = probabilityArray.reduce(reducer, []);
            const randValue = Math.random() * sum;
            let randIndex;
            for(let i = 0; i < probabilityArray.length; i++) {
                if(probabilityArray[i] > randValue) {
                    randIndex = i;
                    break;
                }
            }
            return lettersArray[randIndex];
        },
        createMap : function() {
            const plugin = this;
            plugin.map = new Array(plugin.settings.width);
            plugin.cellsMatrix = new Array(plugin.settings.width);
            plugin.cellsAccessMatrix = new Array(plugin.settings.width);
            for (let x = 0; x < plugin.settings.width; x++) {
                plugin.map[x] = new Array(plugin.settings.height);
                plugin.cellsMatrix[x] = new Array(plugin.settings.height);
                plugin.cellsAccessMatrix[x] = new Array(plugin.settings.height);
                for (let y = 0; y < plugin.settings.height; y++) {
                    plugin.map[x][y] = 0;
                    plugin.cellsMatrix[x][y] = 0;
                    plugin.cellsAccessMatrix[x][y] = {
                        'active': false,
                        'allow': true
                    };
                }
            }
        },
        checkBorder: function(x, y) {
            const plugin = this;
            return (x >= 0 && x < plugin.settings.width) && (y >= 0 && y < plugin.settings.height);
        },
        randomCoordinates: function(availableCoord) {
            return availableCoord[Math.floor(Math.random() * availableCoord.length)];
        },
        getAvailableCloseForBaseWordLetter: function(x, y) {
            const plugin = this;
            const availableClose = [];
            plugin.possibleCoordinates.forEach(coord => {
                if(plugin.checkBorder(x + coord.x, y + coord.y) && !plugin.map[x + coord.x][y + coord.y]) {
                    availableClose.push({x: coord.x, y: coord.y});
                }
            });
            return availableClose;
        },
        fillMapWithBaseWord: function() {
            const plugin = this;
            while (!plugin.tryFillMapWithBaseWord()) {
                plugin.createMap();
            }
        },
        tryFillMapWithBaseWord: function() {
            const plugin = this;
            let x = parseInt(Math.random() * plugin.settings.width);
            let y = parseInt(Math.random() * plugin.settings.height);
            plugin.map[x][y] = plugin.baseWord.charAt(0);
            for (let i = 1; i < plugin.baseWord.length; i++) {
                const availableCoords = plugin.getAvailableCloseForBaseWordLetter(x, y);
                if (!availableCoords.length) {
                    return false;
                }
                const coord = plugin.randomCoordinates(availableCoords);
                x = parseInt(x + coord.x);
                y = parseInt(y + coord.y);
                plugin.map[x][y] = plugin.baseWord.charAt(i);
            }
            return true;
        },
        fillMapWithRandomLetters: function() {
            const plugin = this;
            for (let i = 0; i < plugin.settings.width; i++) {
                for (let j = 0; j < plugin.settings.height; j++) {
                    if (plugin.map[i][j] == 0) {
                        plugin.map[i][j] = plugin.randomLetter();
                    }
                }
            }
        },
        fillCells: function() {
            const plugin = this;
            let index = 0;
            for (let x = 0; x < plugin.settings.width; x++) {
                for (let y = 0; y < plugin.settings.height; y++) {
                    let letter = plugin.map[x][y];
                    let cell = {
                        x: x,
                        y: y,
                        letter: letter,
                        close: []
                    };
                    plugin.cells[index] = cell;
                    plugin.cellsMatrix[x][y] = cell;
                    index++;
                }
            }
        },
        setCloseForCell: function(close, x, y) {
            const plugin = this;
            if(plugin.checkBorder(x,y)) { close.push(plugin.cellsMatrix[x][y]) }
        },
        setProximity: function() {
            const plugin = this;
            plugin.cells.forEach(cell=> {
                let close = cell.close;
                plugin.possibleCoordinates.forEach(coord => {
                    plugin.setCloseForCell(close, cell.x + coord.x, cell.y + coord.y);
                });
            });
        },
        findWordInMatrix: function() {
            const plugin = this;
            const path = [];
            const prefix = '';
            plugin.cells.forEach(cell=> {
                plugin.findWordInMatrixStep(cell, path, prefix, plugin.dictTree);
            });
            plugin.sortAllWordsInOrder();
        },
        findWordInMatrixStep: function(cell, path, prefix, dict) {
            const plugin = this;
            if (path.includes(cell)) return;
            const letter = cell.letter;
            dict = dict[letter];
            if (!dict) return;
            prefix = prefix + letter;
            path = path.concat(cell);
            if (dict._) {
                if(!plugin.existingWordsSet.has(prefix.toUpperCase())) {
                    plugin.existingWords.push(prefix.toUpperCase());
                    plugin.existingWordsSet.add(prefix.toUpperCase());
                }
                const wordPosition = plugin.wordsPaths[prefix.toUpperCase()] = [];
                for (let i = 0; i < path.length; i += 1) {
                    wordPosition.push({x: path[i].x, y: path[i].y});
                }
            }
            const close = cell.close;
            for (let i = 0; i < close.length; i++) {
                cell = close[i];
                plugin.findWordInMatrixStep(cell, path, prefix, dict);
            }
        },
        createMapCanvas: function() {
            const plugin = this;
            const dpr = window.devicePixelRatio || 1;
            const cssW = plugin.settings.width  * plugin.settings.cellSize;
            const cssH = plugin.settings.height * plugin.settings.cellSize;
            plugin.$element.html('');
            plugin.$element.attr('width',  cssW * dpr);
            plugin.$element.attr('height', cssH * dpr);
            plugin.$element[0].style.width  = cssW + 'px';
            plugin.$element[0].style.height = cssH + 'px';
            plugin.canvasMap = plugin.$element[0].getContext('2d');
            plugin.canvasMap.scale(dpr, dpr);
        },
        drawNewMap: function() {
            const plugin = this;
            const cellSize = plugin.settings.cellSize;
            const marginBetweenCells = plugin.settings.marginBetweenCells;
            const width = plugin.settings.width;
            const height = plugin.settings.height;
            plugin.canvasMap.beginPath();
            plugin.canvasMap.fillStyle = '#1d1921';
            plugin.canvasMap.fillRect(0, 0, width*cellSize, height*cellSize);
            plugin.canvasMap.closePath();
            for (let i = 0; i < width; i++) {
                for (let j = 0; j < height; j++) {
                    const letter = plugin.map[i][j];
                    plugin.canvasMap.fillStyle = plugin.settings.cellColor;
                    plugin.canvasMap.lineWidth=1;
                    roundRect(
                        plugin.canvasMap,
                        i*cellSize+(Math.floor(marginBetweenCells/2)),
                        j*cellSize+(Math.floor(marginBetweenCells/2)),
                        cellSize-marginBetweenCells,
                        cellSize-marginBetweenCells,
                        plugin.settings.cellBorderRadius,
                        plugin.settings.cellColor,
                        false
                    );
                    plugin.canvasMap.beginPath();
                    plugin.canvasMap.font = `${plugin.settings.cellFontBold} ${plugin.settings.cellFontSize}px ${plugin.settings.cellFontFamily}`;
                    plugin.canvasMap.textAlign='center';
                    plugin.canvasMap.fillStyle = plugin.settings.cellLetterColor;
                    plugin.canvasMap.fillText(
                        letter.toUpperCase(),
                        i*cellSize+(cellSize/2),
                        j*cellSize+(cellSize/1.6)
                    );
                    plugin.canvasMap.closePath();
                }
            }
        },
        drawCell: function(x, y ,letter, color) {
            const plugin = this;
            roundRect(
                plugin.canvasMap,
                x*plugin.settings.cellSize+(Math.floor(plugin.settings.marginBetweenCells/2)),
                y*plugin.settings.cellSize+(Math.floor(plugin.settings.marginBetweenCells/2)),
                plugin.settings.cellSize-plugin.settings.marginBetweenCells,
                plugin.settings.cellSize-plugin.settings.marginBetweenCells,
                plugin.settings.cellBorderRadius,
                color,
                false
            );
            plugin.canvasMap.beginPath();
            plugin.canvasMap.font = `${plugin.settings.cellFontBold} ${plugin.settings.cellFontSize}px ${plugin.settings.cellFontFamily}`;
            plugin.canvasMap.textAlign='center';
            plugin.canvasMap.fillStyle = plugin.settings.cellLetterColor;
            plugin.canvasMap.fillText(
                letter.toUpperCase(),
                x*plugin.settings.cellSize+(plugin.settings.cellSize/2),
                y*plugin.settings.cellSize+(plugin.settings.cellSize/1.6)
            );
            plugin.canvasMap.closePath();
        },
        bindMouseEvents: function() {
            const plugin = this;
            plugin.unbindEvents();
            const isTouch = 'ontouchstart' in window;
            const startEvents = isTouch ? 'touchstart.kalambeer' : 'mousedown.kalambeer';
            const moveEvents  = isTouch ? 'touchmove.kalambeer'  : 'mousemove.kalambeer';
            const endEvents   = isTouch ? 'touchend.kalambeer'   : 'mouseup.kalambeer';

            plugin.$element.on(startEvents, (event) => {
                plugin.$element.on(moveEvents, plugin.drawingPath.bind(plugin));
                plugin.drawingPath(event);
            });
            plugin.$element.on(endEvents, () => {
                plugin.$element.off(moveEvents);
                plugin.checkWord();
            });
            plugin.$element.on('mouseleave.kalambeer', () => {
                plugin.$element.off(moveEvents);
                plugin.checkWord();
            });
        },
        setCellsAccessMatrix: function(x,y) {
            const plugin = this;
            if(plugin.checkBorder(x,y) && !plugin.cellsAccessMatrix[x][y]['active']) { plugin.cellsAccessMatrix[x][y]['allow'] = true; }
        },
        drawingPath: function(event) {
            event.preventDefault();
            const plugin = this;
            const offset = plugin.$element.offset();
            const cellSize = plugin.settings.cellSize;
            const cellTouchMargin = plugin.settings.cellTouchMargin;
            let tempX, tempY;
            const orig = event.originalEvent;
            if (orig && orig.touches && orig.touches.length > 0) {
                tempX = orig.touches[0].pageX - offset.left;
                tempY = orig.touches[0].pageY - offset.top;
            } else if (orig && orig.changedTouches && orig.changedTouches.length > 0) {
                tempX = orig.changedTouches[0].pageX - offset.left;
                tempY = orig.changedTouches[0].pageY - offset.top;
            } else {
                tempX = event.pageX - offset.left;
                tempY = event.pageY - offset.top;
            }
            let x = Math.floor(tempX/cellSize);
            let y = Math.floor(tempY/cellSize);
            const innerX = tempX - x*cellSize;
            const innerY = tempY - y*cellSize;
            const radius = (cellSize - cellTouchMargin*2)/2;
            const xSqrt = (innerX-(cellSize/2))*(innerX-(cellSize/2));
            const ySqrt = (innerY-(cellSize/2))*(innerY-(cellSize/2));
            if(xSqrt + ySqrt > radius*radius) {
                x = false;
                y = false;
            }
            if(
                x !== false &&
                y !== false &&
                x >= 0 &&
                x < plugin.settings.width &&
                y >= 0 &&
                y < plugin.settings.height
            ) {
                if (
                    plugin.cellsAccessMatrix[x][y]['allow'] &&
                    !plugin.cellsAccessMatrix[x][y]['active']
                ) {
                    plugin.userCurrentWord += plugin.map[x][y].toUpperCase();
                    plugin.userCurrentWordPosition.push({'x': x, 'y': y});
                    $(plugin.settings.currentWordSelector).text(plugin.userCurrentWord);
                    plugin.cellsAccessMatrix[x][y]['active'] = true;
                    plugin.drawCell(x,y,plugin.map[x][y], plugin.settings.cellActiveColor);
                    if(plugin.userCurrentWordPosition.length > 1) {
                        const userCurrentWordPosition = plugin.userCurrentWordPosition;
                        const x1 = userCurrentWordPosition[userCurrentWordPosition.length-2]['x'];
                        const y1 = userCurrentWordPosition[userCurrentWordPosition.length-2]['y'];
                        const x2 = userCurrentWordPosition[userCurrentWordPosition.length-1]['x'];
                        const y2 = userCurrentWordPosition[userCurrentWordPosition.length-1]['y'];
                        plugin.drawArrow(x1, y1, x2, y2);
                    }
                    for (let i = 0; i < plugin.settings.width; i++) {
                        for (let j = 0; j < plugin.settings.height; j++) {
                            plugin.cellsAccessMatrix[i][j]['allow'] = false;
                        }
                    }
                    plugin.possibleCoordinates.forEach(coord => {
                        plugin.setCellsAccessMatrix(x + coord.x,y + coord.y);
                    });
                }
            }
        },
        clearPath: function() {
            const plugin = this;
            for (let i = 0; i < plugin.settings.width; i++) {
                for (let j = 0; j < plugin.settings.height; j++) {
                    plugin.cellsAccessMatrix[i][j]['allow'] = true;
                    plugin.cellsAccessMatrix[i][j]['active'] = false;
                }
            }
            plugin.userCurrentWord = '';
            plugin.userCurrentWordPosition = [];
            plugin.drawNewMap();
            $(plugin.settings.currentWordSelector).text('');
        },
        blockPath: function() {
            const plugin = this;
            for (let i = 0; i < plugin.settings.width; i++) {
                for (let j = 0; j < plugin.settings.height; j++) {
                    plugin.cellsAccessMatrix[i][j]['allow'] = false;
                }
            }
        },
        drawArrow: function(x1, y1, x2, y2) {
            const plugin = this;
            const cellSize = plugin.settings.cellSize;
            const arrowLength = (cellSize / 2) - Math.floor(plugin.settings.arrowLength / 2);
            const lineWidth = Math.round((plugin.settings.arrowLength/4), 0)
            const sideOfTheTriangle1 = lineWidth;
            const sideOfTheTriangle2 = ((Math.sqrt(2) * sideOfTheTriangle1) / 2);
            const arrowEdgeMargin = lineWidth/Math.sqrt(2)/2;
            let triangleCord = new Array(4);
            let marginX1 = 0;
            let marginY1 = 0;
            let marginX2 = 0;
            let marginY2 = 0;
            if(x1 == x2) {
                triangleCord[0] = {'x': -sideOfTheTriangle1, 'y': 0};
                triangleCord[2] = {'x':  sideOfTheTriangle1, 'y': 0};
                triangleCord[3] = {'x': -sideOfTheTriangle1, 'y': 0};
                if(y1 > y2) {
                    marginY1 = - arrowLength + arrowEdgeMargin;
                    marginY2 = - arrowLength - sideOfTheTriangle1 + arrowEdgeMargin;
                    triangleCord[1] = {'x': 0, 'y': -sideOfTheTriangle1 };
                }
                if(y1 < y2) {
                    marginY1 = arrowLength - arrowEdgeMargin;
                    marginY2 = arrowLength + sideOfTheTriangle1 - arrowEdgeMargin;
                    triangleCord[1] = {'x': 0, 'y': sideOfTheTriangle1 };
                }
            }
            else if(y1 == y2) {
                triangleCord[0] = {'x': 0, 'y': -sideOfTheTriangle1 };
                triangleCord[2] = {'x': 0, 'y':  sideOfTheTriangle1 };
                triangleCord[3] = {'x': 0, 'y': -sideOfTheTriangle1 };
                if(x1 > x2) {
                    marginX1 = - arrowLength + arrowEdgeMargin;
                    marginX2 = - arrowLength - sideOfTheTriangle1 + arrowEdgeMargin;
                    triangleCord[1] = {'x': -sideOfTheTriangle1, 'y': 0};
                }
                if(x1 < x2) {
                    marginX1 = arrowLength - arrowEdgeMargin;
                    marginX2 = arrowLength + sideOfTheTriangle1 - arrowEdgeMargin;
                    triangleCord[1] = {'x': sideOfTheTriangle1, 'y': 0};
                }
            }
            else if(y1 > y2) {
                marginY1 = - arrowLength;
                marginY2 = - arrowLength - sideOfTheTriangle2 + arrowEdgeMargin;
                if(x1 > x2) {
                    marginX1 = -arrowLength;
                    marginX2 = - arrowLength - sideOfTheTriangle2 + arrowEdgeMargin;
                    triangleCord =[
                        {'x': -sideOfTheTriangle2, 'y':  sideOfTheTriangle2 },
                        {'x': -sideOfTheTriangle2, 'y': -sideOfTheTriangle2 },
                        {'x':  sideOfTheTriangle2, 'y': -sideOfTheTriangle2 },
                        {'x': -sideOfTheTriangle2, 'y':  sideOfTheTriangle2 }
                    ];
                }
                if(x1 < x2) {
                    marginX1 = arrowLength;
                    marginX2 = arrowLength + sideOfTheTriangle2 - arrowEdgeMargin;
                    triangleCord = [
                        {'x': -sideOfTheTriangle2, 'y': -sideOfTheTriangle2 },
                        {'x':  sideOfTheTriangle2, 'y': -sideOfTheTriangle2 },
                        {'x':  sideOfTheTriangle2, 'y':  sideOfTheTriangle2 },
                        {'x': -sideOfTheTriangle2, 'y': -sideOfTheTriangle2 }
                    ];
                }
            }
            else if(y1 < y2) {
                marginY1 = arrowLength;
                marginY2 = arrowLength + sideOfTheTriangle2 - arrowEdgeMargin;
                if(x1 > x2) {
                    marginX1 = - arrowLength;
                    marginX2 = - arrowLength - sideOfTheTriangle2 + arrowEdgeMargin;
                    triangleCord = [
                        {'x': -sideOfTheTriangle2, 'y': -sideOfTheTriangle2 },
                        {'x': -sideOfTheTriangle2, 'y':  sideOfTheTriangle2 },
                        {'x':  sideOfTheTriangle2, 'y':  sideOfTheTriangle2 },
                        {'x': -sideOfTheTriangle2, 'y': -sideOfTheTriangle2 }
                    ];
                }
                if(x1 < x2) {
                    marginX1 = arrowLength;
                    marginX2 = arrowLength + sideOfTheTriangle2 - arrowEdgeMargin;
                    triangleCord = [
                        {'x': -sideOfTheTriangle2, 'y':  sideOfTheTriangle2 },
                        {'x':  sideOfTheTriangle2, 'y':  sideOfTheTriangle2 },
                        {'x':  sideOfTheTriangle2, 'y': -sideOfTheTriangle2 },
                        {'x': -sideOfTheTriangle2, 'y':  sideOfTheTriangle2 }
                    ];
                }
            }
            plugin.drawArrowInCanvas(x1, y1, x2, y2, marginX1, marginY1, marginX2, marginY2, triangleCord, lineWidth, cellSize);
        },
        drawArrowInCanvas: function(x1, y1, x2, y2, marginX1, marginY1, marginX2, marginY2, triangleCord, lineWidth, cellSize) {
            const plugin = this;
            plugin.canvasMap.beginPath();
            plugin.canvasMap.lineWidth = lineWidth;
            plugin.canvasMap.moveTo(
                x1*cellSize+(cellSize/2)+marginX1,
                y1*cellSize+(cellSize/2)+marginY1
            );
            plugin.canvasMap.lineTo(
                x2*cellSize+(cellSize/2)-marginX2,
                y2*cellSize+(cellSize/2)-marginY2
            );
            plugin.canvasMap.strokeStyle = plugin.settings.arrowColor;
            plugin.canvasMap.stroke();
            plugin.canvasMap.lineWidth = 1;
            plugin.canvasMap.moveTo(
                x2*cellSize+(cellSize/2)-marginX2,
                y2*cellSize+(cellSize/2)-marginY2
            );
            triangleCord.forEach(item => {
                plugin.canvasMap.lineTo(
                x2*cellSize+(cellSize/2)-marginX2+item['x'],
                y2*cellSize+(cellSize/2)-marginY2+item['y']
            );
        });
            plugin.canvasMap.fillStyle = plugin.settings.arrowColor;
            plugin.canvasMap.fill();
            plugin.canvasMap.strokeStyle = plugin.settings.arrowColor;
            plugin.canvasMap.stroke();
            plugin.canvasMap.closePath();
        },
        checkWord: function() {
            const plugin = this;
            clearTimeout(plugin.checkWordTimeout);
            if(plugin.existingWordsSet.has(plugin.userCurrentWord)) {
                plugin.blockPath();
                if(!plugin.userWordsSet.has(plugin.userCurrentWord)) {
                    plugin.drawEventPath(plugin.settings.cellCorrectColor);
                    plugin.userWords.push(plugin.userCurrentWord);
                    plugin.userWordsSet.add(plugin.userCurrentWord);
                    plugin.calculateScore(plugin.userCurrentWord);
                    $(plugin.settings.foundWordsSelector).append(`<span class='word'>${plugin.userCurrentWord}</span>`);
                } else {
                    plugin.drawEventPath(plugin.settings.cellRepetitionColor);
                }
                plugin.userCurrentWord = '';
                plugin.userCurrentWordPosition = [];
                plugin.checkWordTimeout = setTimeout(() => {
                    plugin.clearPath();
                }, plugin.settings.timeForShowingCorrectWord);
            } else {
                plugin.clearPath();
            }
        },
        drawEventPath: function(color) {
            const plugin = this;
            plugin.drawNewMap();
            for (let x = 0; x < plugin.settings.width; x++) {
                for (let y = 0; y < plugin.settings.height; y++) {
                    if(plugin.cellsAccessMatrix[x][y]['active']) {
                        plugin.drawCell(x, y, plugin.map[x][y].toUpperCase(), color);
                    }
                }
            }
            const userCurrentWordPosition = plugin.userCurrentWordPosition;
            for (let i = 0; i < userCurrentWordPosition.length; i++) {
                if(i > 0 ) {
                    plugin.drawArrow(
                        userCurrentWordPosition[i-1]['x'],
                        userCurrentWordPosition[i-1]['y'],
                        userCurrentWordPosition[i]['x'],
                        userCurrentWordPosition[i]['y']
                    )
                }
            }
        },
        calculateScore: function(userCurrentWord) {
            const plugin = this;
            const length = userCurrentWord.length;
            if(length >= 3) {
                plugin.score += (length-2)*(length-2);
            }
            $(plugin.settings.scoreSelector).text(plugin.score);
            plugin.updateProgress();
        },
        updateProgress: function() {
            const plugin = this;
            const percent = plugin.maxScore > 0 ? (plugin.score / plugin.maxScore) * 100 : 0;
            $(plugin.settings.progressFillSelector).css('width', percent.toFixed(2) + '%');
            $(plugin.settings.progressTextSelector).text(percent.toFixed(2) + '%');
            $(plugin.settings.progressFillSelector).parent().attr('aria-valuenow', percent.toFixed(2));
        },
        calculateMaxScore: function() {
            const plugin = this;
            for (let i = 0; i < plugin.existingWords.length; i ++) {
                let word = plugin.existingWords[i];
                let scoreForWord = (word.length-2)*(word.length-2);
                plugin.maxScore += scoreForWord;
            }
            $(plugin.settings.maxScoreSelector).text(plugin.maxScore);
            plugin.updateProgress();
            plugin.time = Math.min(420, 150 + Math.floor(plugin.maxScore / 500) * 30);
        },
        updateCounter: function() {
            const plugin = this;
            let minutes = Math.floor(plugin.time / 60);
            let seconds = plugin.time - minutes * 60;
            $(plugin.settings.timerSelector).text(plugin.formattedTime(minutes, seconds));
        },
        startCounter: function() {
            const plugin = this;
            plugin.updateCounter();
            if(plugin.counter === false) {
                plugin.counter = setInterval(() => {
                    plugin.time--;
                    plugin.updateCounter();
                    if (plugin.time <= 0) {
                        if(plugin.counter !== false) {
                            clearInterval(plugin.counter);
                            plugin.counter = false;
                        }
                        plugin.clearPath();
                        plugin.unbindEvents();
                        plugin.showWordPath();
                        plugin.showAllWords();
                        plugin.showLongestWordPath();
                        plugin.settings.endCallback(plugin.existingWords, plugin.userWords);
                        return;
                    }
                }, 1000);
            }
        },
        sortAllWordsInOrder: function() {
            const plugin = this;
            plugin.existingWords.sort((a, b) => b.length - a.length || b.localeCompare(a));
        },
        formattedTime: function(minutes, seconds) {
            return formatTime(minutes,'0',2)+':'+formatTime(seconds,'0',2);
        },
        unbindEvents: function() {
            const plugin = this;
            plugin.$element.off('.kalambeer');
            $(plugin.settings.allWordsSelector).off('.kalambeer');
        },
        clearFields: function() {
            const plugin = this;
            plugin.cells = new Array(plugin.settings.width*plugin.settings.height);
            plugin.existingWords = [];
            plugin.existingWordsSet = new Set();
            plugin.userWords = [];
            plugin.userWordsSet = new Set();
            plugin.userCurrentWord = '';
            plugin.userCurrentWordPosition = [];
            plugin.score = 0;
            $(plugin.settings.scoreSelector).text(plugin.score);
            plugin.maxScore = 0;
            $(plugin.settings.maxScoreSelector).text(plugin.maxScore);
            plugin.updateProgress();
            plugin.time = 0;
            if(plugin.counter !== false) {
                clearInterval(plugin.counter);
                plugin.counter = false;
            }
            clearTimeout(plugin.checkWordTimeout);
            $(plugin.settings.foundWordsSelector).text('');
            plugin.wordsPaths = {};
            plugin.clearDrawingPath();
        },
        showAllWords: function() {
            const plugin = this;
            for (let i = 0; i < plugin.existingWords.length; i++) {
                const word = plugin.existingWords[i];
                const stateClass = plugin.userWordsSet.has(word) ? ' active' : '';
                $(plugin.settings.allWordsSelector).append(`<button type="button" class="word${stateClass}" aria-pressed="false">${word}</button>`);
            }
        },
        clearDrawingPath: function() {
            const plugin = this;
            plugin.wordPathIsDrawing = false;
            plugin.wordPathAccumulatedTime = 0;
            plugin.wordPathGlobalCounter = 0;
            plugin.wordPathExtended = [];
        },
        drawWordPath: function() {
            const plugin = this;
            if (!plugin.wordPathIsDrawing) {
                return false;
            }
            const time = Date.now();
            plugin.wordPathAccumulatedTime += time - plugin.wordPathLastTime;
            plugin.wordPathLastTime = time;
            while (plugin.wordPathAccumulatedTime >= plugin.settings.wordPathAnimationStep) {
                plugin.wordPathAccumulatedTime -= plugin.settings.wordPathAnimationStep;
                if (!plugin.wordPathIsDrawing) {
                    return false;
                }
                if (plugin.wordPathGlobalCounter < plugin.wordPathExtended.length) {
                    const item = plugin.wordPathExtended[plugin.wordPathGlobalCounter];
                    plugin.wordPathGlobalCounter++;
                    plugin.drawCell(item.x,item.y,item.letter,item.color);
                    if(item.prevX !== false && item.prevY !== false) {
                        plugin.drawArrow(item.prevX,item.prevY,item.x,item.y)
                    }
                } else {
                    plugin.wordPathIsDrawing = false;
                    return false;
                }
            }
            requestAnimationFrame(plugin._boundDrawWordPath);
        },
        showWordPath: function() {
            const plugin = this;
            $(plugin.settings.allWordsSelector).on('click.kalambeer', '.word', function(e) {
                e.preventDefault();
                plugin.clearDrawingPath();
                plugin.clearPath();
                $(plugin.settings.allWordsSelector).find('.word').removeClass('checking').attr('aria-pressed', 'false');
                $(this).addClass('checking').attr('aria-pressed', 'true');
                const word = $(this).text();
                const points = (word.length-2)*(word.length-2);
                const status = plugin.userWordsSet.has(word) ? 'znalezione' : 'pominięte';
                $(plugin.settings.selectedWordSelector).text(word);
                $(plugin.settings.selectedWordMetaSelector).text(`${points} pkt · ${status}`);
                $(plugin.settings.meaningWordSelector).attr('href', `https://sjp.pl/${encodeURIComponent(word.toLowerCase())}`);
                const wordPath = plugin.wordsPaths[word];
                for (let i = 0; i < wordPath.length; i++) {
                    const x = wordPath[i].x;
                    const y = wordPath[i].y;
                    let prevX = false;
                    let prevY = false;
                    if(i > 0) {
                        prevX = wordPath[i-1].x;
                        prevY = wordPath[i-1].y;
                    }
                    const letter = word.charAt(i);
                    const color = plugin.settings.cellCorrectColor;
                    plugin.wordPathExtended.push({x,y,prevX,prevY,letter,color});
                }
                plugin.wordPathIsDrawing = true;
                plugin.wordPathLastTime = Date.now();
                requestAnimationFrame(plugin._boundDrawWordPath);
            });
        },
        showLongestWordPath: function() {
            const plugin = this;
            $(plugin.settings.allWordsSelector).find('.word:first-child').trigger('click');
        }
    };

    const settings = {
        constructor: kalambeerObj,
        methods: kalambeerObj.prototype,
        defaults: {
            'mode': 'basic', //basic for basic dictionary and full for full dictionary - different letters probability
            'width' : 4,
            'height' : 4,
            'cellSize' : 65,
            'arrowLength' : 24,
            'cellTouchMargin': 2,
            'marginBetweenCells': 2,
            'cellBorderRadius': 7,
            'cellColor' : '#C0344B',
            'cellLetterColor' : '#FFFFFF',
            'cellActiveColor' : '#8A1B2D',
            'cellRepetitionColor' : '#DF780A',
            'cellCorrectColor' : '#2B8603',
            'cellFontFamily': 'Arial',
            'cellFontSize': 28,
            'cellFontBold': 600,
            'arrowColor' : '#e8909e',
            'baseWordLengthMin' : 12,
            'baseWordLengthMax' : 15, //max length = 15 due to the limitations of the available dictionary
            'scoreSelector' : '#score',
            'timerSelector' : '#timer',
            'maxScoreSelector' : '#max-score',
            'progressFillSelector' : '#progress-fill',
            'progressTextSelector' : '#progress-text',
            'foundWordsSelector': '#found-words',
            'currentWordSelector': '#current-word',
            'allWordsSelector': '#all-words-list',
            'meaningWordSelector': '#word-meaning',
            'selectedWordSelector': '#word-details-word',
            'selectedWordMetaSelector': '#word-details-meta',
            'dictionaryFullPath' : 'data/dict_tree_basic_compressed',
            'probabilityBasicPath' : 'data/probabilities/probability_basic.json',
            'probabilityFullPath' : 'data/probabilities/probability_full.json',
            'timeForShowingCorrectWord': 350, //in miliseconds
            'wordPathAnimationStep': 350, //in miliseconds - step between word path cells in animation
            initCallback: function() { },
            loadCallback: function() { },
            errorCallback: function(e) { },
            endCallback: function(allWords, foundWords) { }
        }
    };

    $.fn.kalambeer = function(methodOrOptions) {
        const methodsParameters = Array.prototype.slice.call(arguments, 1);
        return this.each(function() {
            if ( ! $.data( this, 'plugin_kalambeer' ) ) {
                const obj = new settings.constructor(this, methodOrOptions);
                obj.load();
                $.data(this, 'plugin_kalambeer', obj);
            } else if (typeof methodOrOptions === 'object') {
                const prev = $.data(this, 'plugin_kalambeer');
                if (prev) {
                    if (prev.counter !== false) clearInterval(prev.counter);
                    clearTimeout(prev.checkWordTimeout);
                    prev.unbindEvents();
                }
                $.removeData(this, 'plugin_kalambeer');
                const obj = new settings.constructor(this, methodOrOptions);
                obj.load();
                $.data(this, 'plugin_kalambeer', obj);
            } else {
                const plugin = $(this).data('plugin_kalambeer');
                if ( plugin[methodOrOptions] ) {
                    plugin[methodOrOptions].apply(plugin, methodsParameters);
                } else {
                    $.error( 'Method ' +  methodOrOptions + ' does not exist on Kalambeer' );
                }
            }
        });
    };

})(document);