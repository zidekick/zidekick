// Fortschritt so zählen wie Zwift: nach der Lage auf der Strecke, nicht nach gefahrener Distanz.
// (Die Distanz weicht davon ab, sobald man nicht genau am Routenstart einsteigt oder kurz abbiegt.)
//
//   lapCm, leadinCm  Zwifts Längen für Runde und Anfahrt in dieser Sitzung (aus dem Log)
//   L                Länge der Runde in den Routendaten; Zwifts Runde beginnt (lapCm - L) davor
//   lapPos           Lage auf der Runde in cm, null wenn gerade nicht auf der Runde
//   ridden           gefahrene Distanz seit Routenwahl in cm (nur für die Anfahrt)
//   checkpoint       Zwifts eigener Checkpoint-Zähler; > 0 heißt: Zwift zählt die Runde
//   completed        von Zwift gemeldete abgeschlossene Runden
//   lastLapDone      zuletzt bekannter Stand in der Runde (falls lapPos fehlt)
export function progress({lapCm, leadinCm, L, lapPos, ridden, checkpoint, completed, loop, lastLapDone = 0}) {
    const offset = lapCm - L; // beide Runden enden an derselben Stelle, also vom Ende her rechnen
    const started = checkpoint > 0 || completed > 0 || ridden >= leadinCm;
    if (!started) {
        // Anfahrt: Die erste Runde zählt inklusive Anfahrt.
        const leadinLeft = leadinCm - ridden;
        return {lap: 1, inLeadin: true, finished: false, done: ridden, left: leadinLeft + lapCm, total: leadinCm + lapCm,
            lapDone: 0, leadinLeft};
    }
    const lapDone = lapPos == null ? lastLapDone : Math.max(0, Math.min(lapCm, lapPos + offset));
    const lap = completed + 1, first = lap === 1;
    const finished = !loop && completed > 0;
    return {
        lap, inLeadin: false, finished,
        done: finished ? lapCm : (first ? leadinCm : 0) + lapDone,
        left: finished ? 0 : lapCm - lapDone,
        total: (first ? leadinCm : 0) + lapCm,
        lapDone, leadinLeft: 0,
    };
}
