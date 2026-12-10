import "@typespec/http";
import "@typespec/openapi3";

using Http;
using OpenAPI;

/**
 * A `@oneOf` form body whose member holds an enum renamed to codes that read as numbers. The text
 * `1` is that member's code `"1"` and the number 1 both, and the other member reads only the number,
 * so the form is read two ways - `ambiguous-form-reading`.
 */
@service(#{ title: "Enum names in forms" })
namespace EnumForms;

enum Grade {
  @encodedName("application/json", "1") FIRST: 10,
  @encodedName("application/json", "2") SECOND: 20,
}

model ByGrade {
  x?: int32 | Grade;
}

model ByNumber {
  x?: int32;
}

@oneOf
union Choice {
  ByGrade,
  ByNumber,
}

@route("/choices")
@post
op choose(@header contentType: "application/x-www-form-urlencoded", @body body: Choice): void;
