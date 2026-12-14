// Hand-picked templates compile() accepts, shared by the unit tests and the
// browser checks that they parse to the tree compile() modelled.

/** Templates and their html with the end tags the parser infers left out. */
export const END_TAG_CASES = [
  // The parser closes everything left open at the end of the input
  [/* html */ "<div></div>", "<div>"],
  [/* html */ "<div><span>a</span><b>b</b></div>", "<div><span>a</span><b>b"],
  [/* html */ "<div><a><p>a</p></a></div>", "<div><a><p>a"],
  [/* html */ "<div><textarea></b></textarea></div>", "<div><textarea></b>"],
  [/* html */ "<div><svg><circle></circle></svg></div>", "<div><svg><circle>"],
  // ...and infers some before a sibling or the end of the parent
  [/* html */ "<ul><li>a</li><li>b</li></ul>", "<ul><li>a<li>b"],
  [/* html */ "<div><ul><li>a</li><li>b</li></ul><p>c</p></div>", "<div><ul><li>a<li>b</ul><p>c"],
  [/* html */ "<dl><dt>a</dt><dd>b</dd><dt>c</dt><dd>d</dd></dl>", "<dl><dt>a<dd>b<dt>c<dd>d"],
  [/* html */ "<div><p>a</p><div>b</div></div>", "<div><p>a<div>b"],
  [/* html */ "<div><section><p>a</p></section><b></b></div>", "<div><section><p>a</section><b>"],
  [
    /* html */ "<table><thead><tr><th>h</th></tr></thead><tbody><tr><td>a</td><td>b</td></tr><tr><td>c</td></tr></tbody><tfoot><tr><td>f</td></tr></tfoot></table>",
    "<table><thead><tr><th>h<tbody><tr><td>a<td>b<tr><td>c<tfoot><tr><td>f",
  ],
  [
    /* html */ "<div><ruby>a<rp>(</rp><rt>b</rt><rp>)</rp></ruby><b></b></div>",
    "<div><ruby>a<rp>(<rt>b<rp>)</ruby><b>",
  ],
  // Kept where what follows would end up inside
  [/* html */ "<ul><li>a</li>x</ul>", "<ul><li>a</li>x"],
  [/* html */ "<ul><li>a</li><!-- @c --><li>b</li></ul>", "<ul><li>a</li><!><li>b"],
  [/* html */ "<div><p>a</p><span>b</span></div>", "<div><p>a</p><span>b"],
  [/* html */ "<div><a><p>a</p></a><b></b></div>", "<div><a><p>a</p></a><b>"],
  [/* html */ "<div><x-y><p>a</p></x-y><b></b></div>", "<div><x-y><p>a</p></x-y><b>"],
  [/* html */ "<div><rt>a</rt><rt>b</rt><b></b></div>", "<div><rt>a</rt><rt>b</rt><b>"],
  // Accepted tradeoff: kept after a left out end tag, as happy-dom then
  // closes only the current node
  [/* html */ "<ul><li><p>a</p></li><li>b</li></ul>", "<ul><li><p>a</li><li>b"],
  // Accepted tradeoff: kept outside <ruby>, where happy-dom treats rt and rp differently
  [
    /* html */ "<section><div><rt>a</rt></div><b></b></section>",
    "<section><div><rt>a</rt></div><b>",
  ],
  // Accepted tradeoff: quirks mode pages do not close <p> at <table>
  [/* html */ "<div><p>a</p><table></table><b></b></div>", "<div><p>a</p><table></table><b>"],
  // Accepted tradeoff: select parsers differ
  [
    /* html */ "<div><select><option>a</option><option>b</option></select><b></b></div>",
    "<div><select><option>a</option><option>b</option></select><b>",
  ],
  // Kept end tags are normalised
  [/* html */ "<div><span>a</SPAN ><b></b></div>", "<div><span>a</span><b>"],
] as const;

/** Markup that looks like the parser could restructure it but does not. */
export const ACCEPTED_TEMPLATES = [
  /* html */ "<ul><li>a</li><li>b</li></ul>",
  /* html */ "<ul><li><ul><li>nested</li></ul></li></ul>",
  /* html */ "<dl><dt>a</dt><dd>b</dd></dl>",
  /* html */ "<p><span>a</span><b>b</b> <a href=#>c</a></p>",
  /* html */ "<div><p>a</p><p>b</p><h1>c</h1><h2>d</h2></div>",
  /* html */ "<p><button><div></div></button></p>",
  /* html */ "<a><div><span></span></div></a>",
  /* html */ "<div><b><i>x</i></b></div>",
  /* html */ "<table><caption>c</caption><colgroup><col></colgroup><thead><tr><th>h</th></tr></thead><tbody><tr><td><table><tbody><tr><td></td></tr></tbody></table></td></tr></tbody></table>",
  /* html */ "<tr><td @a>@b</td><th></th></tr>",
  /* html */ "<tbody><tr @a></tr></tbody>",
  /* html */ "<td><div></div></td>",
  /* html */ "<table><tbody><tr>@a<td></td></tr></tbody></table>",
  /* html */ "<svg><g><circle/></g><foreignObject><div><p></p></div></foreignObject><desc><b>d</b></desc></svg>",
  /* html */ "<math><mi><span></span></mi><mtext><b>x</b></mtext></math>",
  /* html */ "<math><annotation-xml><svg><circle/></svg></annotation-xml></math>",
  // An end tag closes what is open in its element, other than HTML in a foreign one
  /* html */ "<p><span><svg><g></span>@a</p>",
  /* html */ "<p><svg><g><circle></g></svg>@a</p>",
  /* html */ "<p><math><mtext><span><i-x></span></mtext></math>@a</p>",
  /* html */ "<p><select><option>a</option><hr></select></p>",
  /* html */ "<select @a><option @b>x</option><optgroup><option>y</option></optgroup><hr></select>",
  /* html */ "<div><select><button><selectedcontent></selectedcontent></button><option>x</option></select><span @a></span></div>",
  /* html */ "<ruby>a<rp>(</rp><rt>b</rt><rp>)</rp></ruby>",
  /* html */ "<ruby>a<rtc><rt>b</rt><rp>c</rp></rtc></ruby>",
  /* html */ "<ruby>a<rt><span><rp>b</rp></span></rt></ruby>",
  /* html */ "<div><dd><rp>a</rp></dd></div>",
  /* html */ "<form><fieldset><select><option>a</option></select><input><textarea></textarea></fieldset></form>",
  // Text, comments and attribute values only look like end tags
  /* html */ "<div><!-- </p> in a comment --></div>",
  /* html */ "<div><!x</p></div>",
  /* html */ "<div><i y=</p>></i></div>",
  /* html */ "<div><svg><![CDATA[ a </p> b ]]></svg></div>",
  /* html */ "<div><textarea></p></br></textarea><title></p></title></div>",
  /* html */ `<div><script>let s = "</p></br>";</script><style>a::after{content:"</p>"}</style></div>`,
  /* html */ `<div title="</p>" data-x='</br>'></div>`,
];
