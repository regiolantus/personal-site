// the flashcards on /study (src/components/StudyStats.astro): up to three piles
// of words, each card flipped by a click, and a quiz on the forgotten ones.
import type { AnkiStats, AnkiWord } from "../types/anki";

const numFmt = new Intl.NumberFormat("en-US");

/** how long a flashcard takes to turn over. */
const TURN_MS = 360;

/** shows the first pile, with a tab for each one that has words; removes the section when none has. */
export function renderWords(section: HTMLElement, { words, stuck = [], newest = [] }: AnkiStats): void {
  const piles = [
    { label: "I keep forgetting", words },
    { label: "Finally stuck", words: stuck },
    { label: "Newest", words: newest },
  ].filter((pile) => pile.words.length > 0);
  if (piles.length === 0) {
    section.remove();
    return;
  }

  const list = section.querySelector(".st-word-list")!;
  const start = section.querySelector<HTMLButtonElement>(".st-quiz-start")!;
  const tabs = section.querySelector<HTMLElement>(".st-tabs")!;
  const show = (shown: number) => {
    list.replaceChildren(
      ...piles[shown].words.map((word) => {
        const li = el("li", "st-word");
        li.append(flashcard(word));
        return li;
      })
    );
    start.hidden = piles[shown].words !== words;
    [...tabs.children].forEach((tab, i) => tab.setAttribute("aria-pressed", String(i === shown)));
  };
  tabs.replaceChildren(
    ...piles.map(({ label }, i) => {
      const tab = el("button", "ink-button sketch-lite", label) as HTMLButtonElement;
      tab.type = "button";
      tab.addEventListener("click", () => show(i));
      return tab;
    })
  );
  // one pile needs no choosing, only its name.
  if (piles.length === 1) section.querySelector("h2")!.textContent = words.length ? "Words I keep forgetting" : "Words from my flashcards";
  else tabs.hidden = false;
  show(0);
  loadFonts(piles.flatMap((pile) => pile.words));
  mountQuiz(section, words);
}

/**
 * fetches the font slices every pile needs while the page is still filling in.
 * a slice that lands makes the browser lay out all the page's text again, which
 * flashed the whole page the first time a tab was clicked.
 */
function loadFonts(words: AnkiWord[]): void {
  for (const char of new Set(words.flatMap(({ word, reading }) => [...word, ...reading]))) {
    // yomogi only for what oyatsupokke lacks, as in src/styles/study.css.
    document.fonts
      .load("1em Oyatsupokke", char)
      .then((faces) => (faces.length > 0 ? faces : document.fonts.load("1em Yomogi", char)))
      // the words still show, in a fallback face.
      .catch(() => {});
  }
}

/** one card at a time, in a new order each go; the score stays on the page. */
function mountQuiz(section: HTMLElement, words: AnkiWord[]): void {
  const $ = <T extends HTMLElement>(selector: string) => section.querySelector<T>(selector)!;
  const quiz = $(".st-quiz");
  const at = $(".st-quiz-at");
  const holder = $(".st-quiz-card");
  const answers = $(".st-quiz-answers");
  const answerButtons = answers.querySelectorAll<HTMLButtonElement>("button");
  const again = $<HTMLButtonElement>(".st-quiz-again");
  const start = $<HTMLButtonElement>(".st-quiz-start");
  const pile = [$(".st-words-sub"), $(".st-words-bar"), $(".st-word-list")];

  let order: AnkiWord[] = [];
  let asked = 0;
  let knew = 0;

  function begin(): void {
    order = shuffled(words);
    asked = knew = 0;
    for (const part of pile) part.hidden = true;
    quiz.hidden = holder.hidden = answers.hidden = false;
    again.hidden = true;
    ask();
  }

  function ask(): void {
    at.textContent = `${asked + 1} of ${order.length}. Flip the card, then say if you knew it.`;
    const card = flashcard(order[asked]);
    // no answering before looking.
    for (const button of answerButtons) button.disabled = true;
    card.addEventListener("click", () => answerButtons.forEach((button) => (button.disabled = false)), { once: true });
    holder.replaceChildren(card);
    card.focus();
  }

  for (const button of answerButtons) {
    button.addEventListener("click", () => {
      if (button.dataset.answer === "knew") knew++;
      asked++;
      if (asked < order.length) {
        ask();
        return;
      }
      holder.hidden = answers.hidden = true;
      again.hidden = false;
      at.textContent = `You knew ${knew} of ${order.length}.`;
      at.focus();
    });
  }

  start.addEventListener("click", begin);
  again.addEventListener("click", begin);
  $(".st-quiz-stop").addEventListener("click", () => {
    quiz.hidden = true;
    for (const part of pile) part.hidden = false;
    start.focus();
  });
}

function shuffled<T>(items: T[]): T[] {
  const mixed = [...items];
  for (let i = mixed.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [mixed[i], mixed[j]] = [mixed[j], mixed[i]];
  }
  return mixed;
}

/** a flashcard: the word and how often it slipped on the front, its reading and meaning on the back. */
function flashcard({ word, reading, meaning, lapses }: AnkiWord): HTMLButtonElement {
  const front = el("span", "st-face st-front");
  front.append(japanese("st-word-ja", word));
  if (lapses > 0) front.append(el("span", "st-word-lapses", `forgot ${numFmt.format(lapses)} ${lapses === 1 ? "time" : "times"}`));

  const back = el("span", "st-face st-back");
  back.append(japanese("st-word-ja", word));
  // a word in kana is its own reading.
  if (reading && reading !== word) back.append(japanese("st-word-reading", reading));
  back.append(el("span", "st-word-meaning", meaning));

  const card = el("button", "st-flip sketch-lite") as HTMLButtonElement;
  card.type = "button";
  // the word is sized to the card by its length (src/styles/study.css).
  card.style.setProperty("--n", String([...word].length));
  card.append(front, back);
  card.addEventListener("click", () => flip(card));
  return card;
}

/**
 * turns a card over. the card changes at once and the turn is only motion, so a
 * click is never lost; the faces trade places as it stands edge on (TURN_MS and
 * its first third match the visibility delay in src/styles/study.css).
 */
function flip(card: HTMLButtonElement): void {
  const flipped = card.toggleAttribute("data-flipped");
  // the card's own name changes too, but not every screen reader says so.
  const face = card.querySelector(flipped ? ".st-back" : ".st-front")!;
  card
    .closest(".st-words")!
    .querySelector("[role=status]")!
    .replaceChildren(...[...face.children].flatMap((part) => [part.cloneNode(true), " "]));

  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const at = (deg: number) => `perspective(700px) rotateY(${deg}deg)`;
  card.animate(
    [
      { transform: at(0), easing: "ease-in" },
      { transform: at(90), offset: 1 / 3 },
      { transform: at(-90), offset: 1 / 3, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
      { transform: at(0) },
    ],
    TURN_MS
  );
}

export function japanese(className: string, text: string): HTMLElement {
  const node = el("span", className, text);
  node.lang = "ja";
  return node;
}

export function el(tag: string, className: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
