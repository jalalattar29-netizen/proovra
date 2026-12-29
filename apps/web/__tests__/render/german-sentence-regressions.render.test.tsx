import {expect, it} from "vitest";
import {businessText} from "../../lib/business-copy/text";
import {intakeVerifyText} from "../../lib/intake-verify-copy/text";
import {evidenceText} from "../../lib/evidence-copy/text";

it("translates complete DE sentences without changing EN copy", () => {
  {
    const source = "An organization is set up with our team as part of an Enterprise agreement. Collaborating doesn't need one: the people you work with are invited into the owner's Personal Workspace. Everything else — your evidence, your collaboration teams and your plan — lives in your Personal Workspace, and a workspace you were invited into appears under Shared with you.";
    expect(businessText(source, "de")).toBe("Eine Organisation richten Sie im Rahmen eines Enterprise-Vertrags gemeinsam mit uns ein. Für die Zusammenarbeit brauchen Sie keine Organisation. Die Beteiligten werden in den persönlichen Arbeitsbereich des Inhabers eingeladen. Ihre Beweismittel, Teams und Ihr Tarif bleiben in Ihrem persönlichen Arbeitsbereich. Arbeitsbereiche, zu denen Sie eingeladen wurden, finden Sie unter „Mit Ihnen geteilt“.");
    expect(businessText(source, "en")).toBe(source);
  }
  {
    const source = "Whether a redacted copy of this record has been published, and what was reviewed before it was.";
    expect(intakeVerifyText(source, "de")).toBe("Hier sehen Sie, ob eine geschwärzte Kopie dieses Datensatzes veröffentlicht wurde und was vor der Veröffentlichung geprüft wurde.");
    expect(intakeVerifyText(source, "en")).toBe(source);
  }
  {
    const source = "You authored this version, so you cannot approve it. Another owner or administrator of this workspace must approve it; if you are the only one, add a second administrator.";
    expect(evidenceText(source, "de")).toBe("Sie haben diese Version erstellt und können sie daher nicht selbst freigeben. Eine andere Person mit Inhaber- oder Administratorrechten für diesen Arbeitsbereich muss sie freigeben. Falls nur Sie diese Rechte haben, fügen Sie einen zweiten Administrator hinzu.");
    expect(evidenceText(source, "en")).toBe(source);
  }
  {
    const source = "What automated detection found, and what a reviewer decided, for each published version. This is the same summary that travels with the verification package and the report.";
    expect(evidenceText(source, "de")).toBe("Für jede veröffentlichte Version sehen Sie die Ergebnisse der automatischen Erkennung und die Entscheidungen der prüfenden Person. Dieselbe Zusammenfassung ist im Verifizierungspaket und im Bericht enthalten.");
    expect(evidenceText(source, "en")).toBe(source);
  }
  {
    const source = "Nothing published yet, so there is no detection record for this record. It is created when a version is published.";
    expect(evidenceText(source, "de")).toBe("Es wurde noch keine Version veröffentlicht. Das Erkennungsprotokoll für diesen Datensatz wird bei der Veröffentlichung einer Version erstellt.");
    expect(evidenceText(source, "en")).toBe(source);
  }
  {
    const source = "You don't have permission to view policy assignments for this workspace.";
    expect(evidenceText(source, "de")).toBe("Sie dürfen die Richtlinienzuweisungen für diesen Arbeitsbereich nicht einsehen.");
    expect(evidenceText(source, "en")).toBe(source);
  }
  {
    const source = "No regions yet. Draw one on the viewer above, or accept a detection suggestion, to mask part of this record in the redacted copy.";
    expect(evidenceText(source, "de")).toBe("Noch keine Bereiche markiert. Zeichnen Sie oben in der Vorschau einen Bereich ein oder übernehmen Sie einen Erkennungsvorschlag, um einen Teil des Datensatzes in der Kopie zu schwärzen.");
    expect(evidenceText(source, "en")).toBe(source);
  }
  {
    const source = "Draw one region across a range of registered frames. The server groups the resulting detections into tracks you can then approve, reject, merge, or split below.";
    expect(evidenceText(source, "de")).toBe("Markieren Sie einen Bereich über mehrere registrierte Einzelbilder hinweg. Der Server fasst die Erkennungen zu Spuren zusammen. Diese können Sie unten bestätigen, ablehnen, zusammenführen oder teilen.");
    expect(evidenceText(source, "en")).toBe(source);
  }
  {
    const source = "This workspace is not part of an organization, so an organization-wide security policy does not apply";
    expect(businessText(source, "de")).toBe("Dieser Arbeitsbereich gehört zu keiner Organisation. Daher gilt keine organisationsweite Sicherheitsrichtlinie");
    expect(businessText(source, "en")).toBe(source);
  }
  {
    const source = "Human review of a sample of closed reviews. Verdicts feed reviewer accuracy metrics.";
    expect(evidenceText(source, "de")).toBe("Abgeschlossene Prüfungen werden stichprobenartig von Menschen nachgeprüft. Die Ergebnisse fließen in die Bewertung der Prüfgenauigkeit ein.");
    expect(evidenceText(source, "en")).toBe(source);
  }
});
