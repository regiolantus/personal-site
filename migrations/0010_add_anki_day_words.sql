-- what the flashcards card's tooltip says about a day besides its counts. all three are
-- null on days pushed by add-ons from before they sent them.
-- share of the day's due cards remembered, 0 to 100.
ALTER TABLE anki_reviews ADD COLUMN remembered INTEGER;
-- the day's new words, as json (AnkiStarted in src/types/anki.ts); null when there were none.
ALTER TABLE anki_reviews ADD COLUMN started TEXT;
-- the words forgotten most that day, as json (AnkiMissed[]); null on days with new words.
ALTER TABLE anki_reviews ADD COLUMN missed TEXT;
