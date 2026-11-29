// Keyword hints for gpt-transcribe. These are hints, not required output: the
// model may still choose other spellings. Keywords may not contain "<", ">",
// CR or LF (the API rejects the request).
export const GTA_KEYWORDS = [
  // The app
  "Vicki",
  "Viggy",
  "Vice Guide",
  // The game
  "GTA VI",
  "GTA 6",
  "Grand Theft Auto VI",
  "Story Mode",
  // Places
  "Leonida",
  "Vice City",
  "Vice Beach",
  "Leonida Keys",
  "Port Gellhorn",
  "Ambrosia",
  "Grassrivers",
  "Mount Kalaga",
  "Kalaga National Park",
  // People
  "Jason",
  "Jason Duval",
  "Lucia",
  "Lucia Caminos",
  "Cal Hampton",
  "Boobie Ike",
  "Dre'Quan Priest",
  "Real Dimez",
  "Raul Bautista",
  "Brian Heder",
  // Businesses, missions, and game terms
  "Ammu-Nation",
  "Sinfrontera",
  "The Cartel Heist",
  "Hidden Charges",
  "safehouse",
  "wanted level",
  "Retry Checkpoint",
] as const;

// Free-form context about the recording (gpt-transcribe's `prompt`).
export const TRANSCRIBE_CONTEXT =
  "A player is asking Vicki (also called Viggy), a game guide for Grand Theft Auto VI Story Mode, a question about missions, places, characters, weapons, or prices in the state of Leonida.";
