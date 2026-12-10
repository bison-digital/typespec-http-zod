import "@typespec/http";

using Http;

/**
 * **Enum members renamed on the wire with `@encodedName`, the depth fixture.** From
 * `@typespec/openapi3` 1.18, an enum member is published as its `application/json` encoded name where
 * it has one, else its value, else its name - the compiler's `resolveEncodedEnumMemberValue` - so an
 * integer member encoded as a string is a string, and an enum whose every member is is a string enum.
 * The corpus has no `@encodedName` on an enum member, so this supplies one of each kind.
 *
 * Each enum is reached through a required property of a model, where the comparison sends the
 * document's values to the validator; and each holds one JSON type once encoded, since openapi3
 * refuses an enum of two (`enum-unique-type`). No operation is declared: openapi3 publishes every
 * model, enum and union a service declares as a component, and the comparison grades components.
 * Nothing carries a `format`, which the comparison counts and does not grade.
 */
@service(#{ title: "Enum names" })
namespace EnumNames;

/** Strings once encoded: a name, a value renamed, and an integer renamed to a string. */
enum Stock {
  inStock,
  @encodedName("application/json", "backorder") delayed: "delayed",
  @encodedName("application/json", "discontinued") RETIRED: 2,
}

/** Integers: one plain, one renamed only for XML, which a JSON document does not read. */
enum Shelf {
  LOWER: 0,
  @encodedName("application/xml", "upper") UPPER: 7,
}

/** Every integer member renamed: a string enum on the wire. */
enum Binding {
  @encodedName("application/json", "hardcover") HARDCOVER: 1,
  @encodedName("application/json", "paperback") PAPERBACK: 2,
}

model Book {
  title: string;
  stock: Stock;
  shelf: Shelf;
  binding: Binding;
  /** A default is published encoded, as the member it names is. */
  restock?: Stock = Stock.RETIRED;
}

/** A string member renamed, dispatched on. */
enum Medium {
  @encodedName("application/json", "print") paper: "paper",
  ebook,
}

@discriminator("medium")
model Copy {
  medium: Medium;
}

model PrintCopy extends Copy {
  medium: Medium.paper;
  isbn: string;
}

model Ebook extends Copy {
  medium: Medium.ebook;
  url: string;
}

/** An integer enum whose members are all renamed to strings, dispatched on. */
@discriminator("binding")
model Edition {
  binding: Binding;
}

model Hardback extends Edition {
  binding: Binding.HARDCOVER;
  jacket: boolean;
}

model Softback extends Edition {
  binding: Binding.PAPERBACK;
}

model Shipment {
  copy: Copy;
  edition: Edition;
}
