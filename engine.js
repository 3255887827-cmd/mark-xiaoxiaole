/*
 * mark消消乐 · 核心逻辑
 * 纯函数、零依赖，可在浏览器和 Node.js 测试中共用。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MarkMatchEngine = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var DEFAULT_ROWS = 7;
  var DEFAULT_COLS = 7;
  var DEFAULT_TYPES = 6;

  /** 可复现的伪随机数（用于测试和每日挑战种子）。 */
  function createRng(seed) {
    var a = (Number(seed) >>> 0) || 0x9e3779b9;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function randomInt(rng, max) {
    return Math.floor(rng() * max);
  }

  function indexOf(row, col, cols) {
    return row * cols + col;
  }

  function rowOf(index, cols) {
    return Math.floor(index / cols);
  }

  function colOf(index, cols) {
    return index % cols;
  }

  function isValidBoard(board, rows, cols) {
    return Array.isArray(board) && board.length === rows * cols;
  }

  function isSpecial(board, index) {
    return typeof board[index] === 'number' && board[index] >= 0;
  }

  function areAdjacent(a, b, cols) {
    var ar = rowOf(a, cols);
    var ac = colOf(a, cols);
    var br = rowOf(b, cols);
    var bc = colOf(b, cols);
    return Math.abs(ar - br) + Math.abs(ac - bc) === 1;
  }

  /**
   * 找出所有长度 >= 3 的横竖同款连线。
   * 返回去重后的 cells（清除目标）以及每条连线的明细（计分和特效使用）。
   */
  function findMatches(board, rows, cols) {
    if (!isValidBoard(board, rows, cols)) {
      throw new Error('findMatches: invalid board');
    }

    var marked = new Uint8Array(rows * cols);
    var runs = [];
    var r;
    var c;
    var end;
    var type;
    var cells;
    var i;

    // 横向
    for (r = 0; r < rows; r++) {
      c = 0;
      while (c < cols) {
        type = board[indexOf(r, c, cols)];
        end = c + 1;
        if (type >= 0) {
          while (
            end < cols &&
            board[indexOf(r, end, cols)] === type
          ) {
            end++;
          }
        }
        if (type >= 0 && end - c >= 3) {
          cells = [];
          for (i = c; i < end; i++) {
            marked[indexOf(r, i, cols)] = 1;
            cells.push(indexOf(r, i, cols));
          }
          runs.push({
            orientation: 'h',
            type: type,
            length: end - c,
            cells: cells,
            row: r,
            col: c
          });
        }
        c = end;
      }
    }

    // 纵向
    for (c = 0; c < cols; c++) {
      r = 0;
      while (r < rows) {
        type = board[indexOf(r, c, cols)];
        end = r + 1;
        if (type >= 0) {
          while (
            end < rows &&
            board[indexOf(end, c, cols)] === type
          ) {
            end++;
          }
        }
        if (type >= 0 && end - r >= 3) {
          cells = [];
          for (i = r; i < end; i++) {
            marked[indexOf(i, c, cols)] = 1;
            cells.push(indexOf(i, c, cols));
          }
          runs.push({
            orientation: 'v',
            type: type,
            length: end - r,
            cells: cells,
            row: r,
            col: c
          });
        }
        r = end;
      }
    }

    var allCells = [];
    for (i = 0; i < marked.length; i++) {
      if (marked[i]) allCells.push(i);
    }

    return { cells: allCells, runs: runs };
  }

  /** 交换两个格子并返回结果，不校验合法性。 */
  function swapCells(board, a, b) {
    var tmp = board[a];
    board[a] = board[b];
    board[b] = tmp;
    return board;
  }

  /** 这次交换是否需要回退（交换后没有任何可消除项）。 */
  function wouldSwapMatch(board, rows, cols, a, b) {
    if (!areAdjacent(a, b, cols)) return false;
    swapCells(board, a, b);
    var matched = findMatches(board, rows, cols).cells.length > 0;
    swapCells(board, a, b);
    return matched;
  }

  /** 当前棋盘是否至少存在一步有效交换。 */
  function hasValidMove(board, rows, cols) {
    if (!isValidBoard(board, rows, cols)) {
      throw new Error('hasValidMove: invalid board');
    }
    var r;
    var c;
    var i;
    var j;
    for (r = 0; r < rows; r++) {
      for (c = 0; c < cols; c++) {
        i = indexOf(r, c, cols);
        if (c + 1 < cols) {
          j = indexOf(r, c + 1, cols);
          if (board[i] !== board[j] && wouldSwapMatch(board, rows, cols, i, j)) {
            return true;
          }
        }
        if (r + 1 < rows) {
          j = indexOf(r + 1, c, cols);
          if (board[i] !== board[j] && wouldSwapMatch(board, rows, cols, i, j)) {
            return true;
          }
        }
      }
    }
    return false;
  }

  /** 返回一个可行的交换提示，找不到返回 null。 */
  function findHint(board, rows, cols) {
    if (!isValidBoard(board, rows, cols)) {
      throw new Error('findHint: invalid board');
    }
    var r;
    var c;
    var i;
    var j;
    for (r = 0; r < rows; r++) {
      for (c = 0; c < cols; c++) {
        i = indexOf(r, c, cols);
        if (c + 1 < cols) {
          j = indexOf(r, c + 1, cols);
          if (board[i] !== board[j] && wouldSwapMatch(board, rows, cols, i, j)) {
            return { a: i, b: j };
          }
        }
        if (r + 1 < rows) {
          j = indexOf(r + 1, c, cols);
          if (board[i] !== board[j] && wouldSwapMatch(board, rows, cols, i, j)) {
            return { a: i, b: j };
          }
        }
      }
    }
    return null;
  }

  /**
   * 生成一块没有初始三连、且至少有一步可走的棋盘。
   * 用“不要和左边两个/上边两个相同”的规则填充，通常一次即可成功。
   */
  function createBoard(rows, cols, typeCount, rng) {
    rows = rows || DEFAULT_ROWS;
    cols = cols || DEFAULT_COLS;
    typeCount = typeCount || DEFAULT_TYPES;
    rng = rng || Math.random;

    if (rows < 3 || cols < 3) throw new Error('createBoard: board too small');
    if (typeCount < 3) throw new Error('createBoard: need at least 3 types');

    var attempt;
    for (attempt = 0; attempt < 300; attempt++) {
      var board = new Array(rows * cols);
      var r;
      var c;
      for (r = 0; r < rows; r++) {
        for (c = 0; c < cols; c++) {
          var banned = {};
          if (c >= 2 && board[indexOf(r, c - 1, cols)] === board[indexOf(r, c - 2, cols)]) {
            banned[board[indexOf(r, c - 1, cols)]] = true;
          }
          if (r >= 2 && board[indexOf(r - 1, c, cols)] === board[indexOf(r - 2, c, cols)]) {
            banned[board[indexOf(r - 1, c, cols)]] = true;
          }
          var choices = [];
          for (var t = 0; t < typeCount; t++) {
            if (!banned[t]) choices.push(t);
          }
          board[indexOf(r, c, cols)] = choices[randomInt(rng, choices.length)];
        }
      }
      // 填充规则已经避免三连；这里再确认一次，保持稳妥。
      if (findMatches(board, rows, cols).cells.length === 0 && hasValidMove(board, rows, cols)) {
        return board;
      }
    }
    throw new Error('createBoard: could not build a playable board');
  }

  /**
   * 清除之后让棋子下落，并在顶部补充新棋子。
   * 传入的 board 中应把待清除格子设为 -1（或 null）。
   * 返回新的 board 与下落明细，供界面播放动画。
   */
  function collapseBoard(board, rows, cols, typeCount, rng) {
    if (!isValidBoard(board, rows, cols)) {
      throw new Error('collapseBoard: invalid board');
    }
    rng = rng || Math.random;
    var next = new Array(rows * cols);
    var falls = [];
    var c;
    var r;
    var write;
    var type;

    for (c = 0; c < cols; c++) {
      write = rows - 1;
      for (r = rows - 1; r >= 0; r--) {
        type = board[indexOf(r, c, cols)];
        if (typeof type === 'number' && type >= 0) {
          next[indexOf(write, c, cols)] = type;
          if (write !== r) {
            falls.push({
              row: write,
              col: c,
              index: indexOf(write, c, cols),
              distance: write - r,
              isNew: false,
              type: type
            });
          }
          write--;
        }
      }
      for (r = write; r >= 0; r--) {
        type = randomInt(rng, typeCount);
        next[indexOf(r, c, cols)] = type;
        falls.push({
          row: r,
          col: c,
          index: indexOf(r, c, cols),
          distance: r + 1,
          isNew: true,
          type: type
        });
      }
    }

    return { board: next, falls: falls };
  }

  /** 一次性处理连锁消除，用于 Node 测试或快速模拟。 */
  function resolveBoard(board, rows, cols, typeCount, rng) {
    var current = board.slice();
    var chain = 0;
    var score = 0;
    var cleared = 0;
    var maxRun = 0;
    rng = rng || Math.random;

    while (true) {
      var matches = findMatches(current, rows, cols);
      if (matches.cells.length === 0) break;
      chain++;
      score += scoreForMatch(matches.cells.length, matches.runs, chain);
      cleared += matches.cells.length;
      matches.runs.forEach(function (run) {
        maxRun = Math.max(maxRun, run.length);
      });
      for (var i = 0; i < matches.cells.length; i++) {
        current[matches.cells[i]] = -1;
      }
      var collapsed = collapseBoard(current, rows, cols, typeCount, rng);
      current = collapsed.board;
    }

    return {
      board: current,
      chain: chain,
      score: score,
      cleared: cleared,
      maxRun: maxRun
    };
  }

  /** 在稳定棋盘上找一个可消除的交换，并完成处理；给自动测试使用。 */
  function playOneMove(board, rows, cols, typeCount, rng) {
    var hint = findHint(board, rows, cols);
    if (!hint) return null;
    var next = board.slice();
    swapCells(next, hint.a, hint.b);
    return resolveBoard(next, rows, cols, typeCount, rng);
  }

  /**
   * 计分：每个表情 10 分，连锁层数越高倍数越高；
   * 4 连、5 连以上还有额外奖励。
   */
  function scoreForMatch(cellCount, runs, chain) {
    chain = chain || 1;
    var bonus = 0;
    for (var i = 0; i < runs.length; i++) {
      if (runs[i].length === 4) bonus += 15;
      else if (runs[i].length >= 5) bonus += 45 + (runs[i].length - 5) * 20;
    }
    return (cellCount * 10 + bonus) * chain;
  }

  /** 保证洗牌后没有初始三连且可继续游玩。 */
  function shuffleBoard(rows, cols, typeCount, rng) {
    return createBoard(rows, cols, typeCount, rng);
  }

  return {
    VERSION: '1.0.0',
    DEFAULT_ROWS: DEFAULT_ROWS,
    DEFAULT_COLS: DEFAULT_COLS,
    DEFAULT_TYPES: DEFAULT_TYPES,
    createRng: createRng,
    indexOf: indexOf,
    rowOf: rowOf,
    colOf: colOf,
    areAdjacent: areAdjacent,
    findMatches: findMatches,
    swapCells: swapCells,
    wouldSwapMatch: wouldSwapMatch,
    hasValidMove: hasValidMove,
    findHint: findHint,
    createBoard: createBoard,
    collapseBoard: collapseBoard,
    resolveBoard: resolveBoard,
    playOneMove: playOneMove,
    scoreForMatch: scoreForMatch,
    shuffleBoard: shuffleBoard
  };
});
