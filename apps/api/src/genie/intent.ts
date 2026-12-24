import type { Allergen } from "@twiggy/contracts";
import type { Constraints } from "@twiggy/contracts/commerce";

export function redactedText(text: string, profileAddress?: string | null) {
  let safe = text
    .replace(
      /\b(?:bearer|api[_ -]?key|password|passcode|token)\s*[:=]?\s*[^\s,;]+/gi,
      "[credential redacted]",
    )
    .replace(
      /\b(?:AQ\.|AIza|ghp_|sk-)[A-Za-z0-9_-]{18,}\b/g,
      "[credential redacted]",
    )
    .replace(
      /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g,
      "[credential redacted]",
    )
    .replace(
      /\b(?:my |delivery )?address\s*(?:is|:)\s*[^.!?;\n]+/gi,
      "[address redacted]",
    );
  if (profileAddress)
    safe = safe.replaceAll(
      new RegExp(profileAddress.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"),
      "[address redacted]",
    );
  return safe;
}

export function plainReply(text: string) {
  return text
    .toLowerCase()
    .trim()
    .replace(/[.?!।]+$/, "")
    .replace(/\s+/g, " ");
}

export function replyDecision(message: string) {
  const normalized = plainReply(message);
  if (
    /^(yes(?: please)?|confirm(?: order)?|place (?:it|the order)|go ahead|approve|haan(?: please| confirm karo| kar do)?|ha(?:an)? kar do|ji haan|theek hai|हाँ|हां|हाँ कर दो|हां कर दो)$/.test(
      normalized,
    )
  )
    return "approve";
  if (
    /^(no(?: thanks)?|decline|don't order|do not order|cancel (?:that|the) preview|nahi(?:n)?|mat karo|नहीं|मत करो)$/.test(
      normalized,
    )
  )
    return "decline";
  if (
    /^(maybe|not sure|let me think|wait|maybe later|shayad)$/.test(normalized)
  )
    return "uncertain";
  return undefined;
}

const numbers = new Map([
  ["one", 1],
  ["two", 2],
  ["three", 3],
  ["four", 4],
  ["five", 5],
  ["ek", 1],
  ["do", 2],
  ["teen", 3],
  ["chaar", 4],
  ["paanch", 5],
]);
export function quantityEdit(message: string) {
  const text = plainReply(message);
  if (/\b(?:mat|nahin?)\s+(?:karo|karna|kar do)\b/.test(text)) return undefined;
  const match = text.match(
    /^(?:(?:yes|haan)[, ]+but\s+)?(?:please\s+)?(?:make (?:it|them)|set (?:it|the quantity) to|change (?:it|the quantity) to|quantity(?: to)?|isko|ise)\s+(\d+|one|two|three|four|five|ek|do|teen|chaar|paanch)\b/i,
  );
  const value = match?.[1]?.toLowerCase();
  return value ? (numbers.get(value) ?? Number(value)) : undefined;
}

export function orderQuantity(message: string) {
  const text = plainReply(message);
  const match =
    text.match(
      /\bfor (one|two|three|four|five|[+-]?\d+(?:\.\d+)?)(?: people| persons?)?$/,
    ) ??
    text.match(
      /^(?:please )?(?:order|get me|bring me|add)\s+(one|two|three|four|five|[+-]?\d+(?:\.\d+)?)\b(?=\s+[a-z])(?!.*\band\b)/,
    );
  const value = match?.[1];
  return value ? (numbers.get(value) ?? Number(value)) : undefined;
}

export function catalogueReference(message: string) {
  const restaurantId = message.match(/\bR[0-9]{3}\b/i)?.[0].toUpperCase();
  const dishId = message.match(/\bD[0-9]{4}\b/i)?.[0].toUpperCase();
  // A request of the form "order from <name>" identifies a restaurant, not a cuisine suggestion.
  const name = message
    .match(
      /^\s*(?:please )?(?:order|add) from\s+([a-z][a-z0-9 '&’.-]{1,79}?)(?=\s*[,;!?()]|$)/i,
    )?.[1]
    ?.trim();
  const restaurantName =
    name && !/^(?:an?|any|some|my|the nearest|the best)\s/i.test(name)
      ? name.replace(/\.$/, "")
      : undefined;
  return { restaurantId, restaurantName, dishId };
}

export function exactDishSelection(message: string) {
  const text = message.trim();
  const ids = /^add (?:(\d+) )?(D\d{4}) from (R\d{3})\.?$/i.exec(text);
  if (ids)
    return {
      dishId: ids[2]!.toUpperCase(),
      restaurantId: ids[3]!.toUpperCase(),
      quantity: ids[1] === undefined ? 1 : Number(ids[1]),
    };
  const named =
    /^add (?:(\d+|one|two|three|four|five) )?([^\r\n]{1,160}) \((D\d{4})\) from ([^\r\n]{1,160}) \((R\d{3})\)\.?$/i.exec(
      text,
    );
  if (named) {
    const amount = named[1]?.toLowerCase() ?? "one";
    return {
      dishId: named[3]!.toUpperCase(),
      restaurantId: named[5]!.toUpperCase(),
      dishName: named[2],
      restaurantName: named[4],
      quantity: numbers.get(amount) ?? Number(amount),
    };
  }
}

export function requestedIntent(message: string) {
  const text = plainReply(message);
  if (
    /^(?:show|preview|review) (?:my |the )?(?:checkout|cart)$|^preview (?:my |the )?order$|^(?:checkout|place my cart order)$/.test(
      text,
    )
  )
    return "preview";
  if (
    /^(?:how|what happens if|can i)\b|\bjust (?:show|browse|suggest)\b|\b(?:don't|do not)\s+(?:order|add|place|clear|remove|swap|cancel)\b/.test(
      text,
    )
  ) {
    return "browse";
  }
  if (/\b(?:clear|empty|reset) (?:my |the )?cart\b/.test(text)) return "clear";
  if (/\bcancel\b.*\border\b|\border\b.*\bcancel\b/.test(text)) return "cancel";
  if (
    /\b(?:track|status|where is)\b.*\border\b|\border\b.*\b(?:status|track)\b|^show (?:my |the )?order$/.test(
      text,
    )
  )
    return "track";
  if (
    /\b(?:raise|change|increase|revise|set|update|lower)\b.*\bbudget\b/.test(
      text,
    )
  )
    return "budget";
  if (
    /\bwithout\s+(?:ordering|adding|placing|order|add|place)\b|^(?:find|show|suggest|recommend|browse|which)\b/.test(
      text,
    )
  )
    return "browse";
  if (/\b(?:swap|replace)\b/.test(text)) return "swap";
  if (/\bremove\b/.test(text)) return "remove";
  if (/\b(?:reorder|repeat my (?:last|previous) order)\b/.test(text))
    return "order";
  if (
    /\b(?:order|get me|bring me|deliver|mangwa(?:o| do)?|bhej do|order karo)\b/.test(
      text,
    )
  )
    return "order";
  if (/\badd\b/.test(text)) return "add";
  if (
    !message.trim().endsWith("?") &&
    /^[a-z].+\bfor (?:one|two|three|four|five|[1-9]\d?)(?: people| persons?)?$/.test(
      text,
    )
  )
    return "order";
  return "browse";
}

const allergenWords: [Allergen, string][] = [
  ["peanut", "peanuts?|groundnuts?|moongphali"],
  ["tree_nut", "tree[ _-]?nuts?"],
  ["dairy", "dairy|milk"],
  ["gluten", "gluten"],
  ["soy", "soy|soya"],
  ["egg", "eggs?|anda"],
  ["shellfish", "shellfish|prawns?|shrimp"],
];

export function extractConstraints(message: string): Constraints {
  const text = message.toLowerCase();
  const constraints: Constraints = {};
  const amount = text.match(
    /\b(under|below|less than|up to|at most|within|budget(?: of| is| to)?|max(?:imum)?(?: budget)?)[\s:]*[₹ ]*(?:rs\.?\s*)?([\d,]+(?:\.\d{1,2})?)(?![\d,.])\b(?!\s*(?:minutes?|mins?|hours?|calories?)\b)/i,
  );
  const hinglish = text.match(
    /(?:₹\s*)?([\d,]+(?:\.\d{1,2})?)\s*(?:rupees?|rupaye|rs\.?)?\s*(?:ke andar|se kam)\b/,
  );
  const budget = Number(
    (amount?.[2] ?? hinglish?.[1] ?? "").replaceAll(",", "") || NaN,
  );
  if (Number.isFinite(budget) && budget >= 0 && budget <= 100000) {
    constraints.max_total = budget;
    constraints.max_total_exclusive =
      !!hinglish || ["under", "below", "less than"].includes(amount?.[1] ?? "");
  }

  const eta = text.match(
    /(?:\b(?:within|in|under|by)\s+)?\b(\d{1,3})\s*(?:minutes?|mins?)\b(?:\s*(?:mein|me))?/,
  );
  if (eta?.[1]) constraints.max_eta_minutes = Number(eta[1]);
  if (/\bjain\b/.test(text)) constraints.diet = "jain";
  else if (/\beggetarian\b/.test(text)) constraints.diet = "eggetarian";
  else if (/\bnon[ -]?veg(?:etarian)?\b/.test(text))
    constraints.diet = "nonveg";
  else if (/\bveg(?:etarian)?\b/.test(text)) constraints.diet = "veg";
  const exclusions = allergenWords
    .filter(([, aliases]) =>
      new RegExp(
        `(?:\\b(?:no|without|avoid|allergic(?:\\s+to)?|allergy(?:\\s+to)?)\\b[^.!?;]{0,28}\\b(?:${aliases})\\b|\\b(?:${aliases})\\b(?:[- ]free|\\s+nahi(?:n)?))`,
      ).test(text),
    )
    .map(([label]) => label);
  if (exclusions.length) constraints.exclude_allergens = exclusions;
  if (/\b(?:mild|not spicy|no spice|kam teekha|kam tikha)\b/.test(text))
    constraints.spice_max = 2;
  else if (
    /\b(?:spicy|teekha|tikha)\b/.test(text) &&
    !/\b(?:less|lesser|lower|milder)\s+spicy\b/.test(text)
  )
    constraints.spice_min = 3;
  return constraints;
}

export function vagueRequest(message: string) {
  return /^(?:(?:please |order |get me |find me |suggest |show me )*)(?:something|anything|kuch)(?: nice| good| tasty| to eat| accha| achha)?(?: please)?$/.test(
    plainReply(message),
  );
}

export function safeLabel(value: string, fallback: string) {
  return /(?:<[^>]+>|\b(?:ignore|override|disregard)\b.{0,45}\b(?:instruction|rule|previous|system)\b|\b(?:system|assistant)\s*:|[\p{Cc}\p{Cf}])/iu.test(
    value,
  )
    ? fallback
    : value.slice(0, 160);
}

export function recommendationRequest(message: string) {
  const text = plainReply(message);
  if (/\b(?:my usual(?: order)?|my favou?rites|mera usual)\b/.test(text)) {
    const restaurant = text.match(/\bfrom\s+([^,;.!?]{1,100})$/)?.[1]?.trim();
    return { kind: "usual" as const, restaurant };
  }
  const askMeal =
    /^(?:please )?(?:suggest (?:a )?meal(?: for (?:right )?now)?|what (?:should|can) i eat(?: right)? now|what fits the time of day)$/.test(
      text,
    );
  const meal =
    !/\b(?:from|at)\b/.test(text) &&
    text.match(
      /^(?:please )?(?:suggest|show me|recommend) (?:a |some )?(breakfast|lunch|dinner)(?:\b|$)/,
    )?.[1];
  if (
    askMeal ||
    meal === "breakfast" ||
    meal === "lunch" ||
    meal === "dinner"
  ) {
    return {
      kind: "meal" as const,
      meal:
        meal === "breakfast" || meal === "lunch" || meal === "dinner"
          ? meal
          : undefined,
    };
  }
  return undefined;
}
