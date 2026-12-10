import "@typespec/http";

using Http;

/**
 * An integer enum with one member renamed: an integer and a string on the wire. openapi3 refuses an
 * enum of two JSON types (`enum-unique-type`), so this is compiled by this emitter alone, for what
 * its shared vocabulary and validator say.
 */
@service(#{ title: "Mixed enum names" })
namespace MixedEnum;

enum Edition {
  FIRST: 1,
  @encodedName("application/json", "second") SECOND: 2,
}

model Book {
  edition: Edition;
}

@route("/books") @post op add(@body body: Book): void;
