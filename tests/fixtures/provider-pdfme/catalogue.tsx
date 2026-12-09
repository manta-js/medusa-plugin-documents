/** @jsxImportSource @pdfme/jsx */
/** Synthetic test-only application template. Not registered or included in the npm runtime package. */
import {
  Document,
  Page,
  Stack,
  Row,
  Box,
  Text,
  Image,
  renderToTemplate,
} from "@pdfme/jsx";
import { text, image, rectangle } from "@pdfme/schemas";
import {
  createPdfmeJsxProvider,
  type PdfmeJsonData,
} from "../../../src/providers/pdfme/jsx.js";

interface Product {
  sku: string;
  name: string;
  description: string;
  price: number;
  image: string;
}
function productsFrom(data: PdfmeJsonData): Product[] {
  if (!Array.isArray(data.products) || data.products.length !== 6)
    throw new Error("This catalogue requires exactly six products");
  return data.products.map((value) => {
    if (
      !value ||
      Array.isArray(value) ||
      typeof value !== "object" ||
      typeof value.sku !== "string" ||
      value.sku.length > 40 ||
      typeof value.name !== "string" ||
      value.name.length > 80 ||
      typeof value.description !== "string" ||
      value.description.length > 160 ||
      typeof value.price !== "number" ||
      value.price < 0 ||
      typeof value.image !== "string" ||
      !/^data:image\/(png|jpeg);base64,/.test(value.image)
    ) {
      throw new Error(
        "Invalid synthetic catalogue product; images must be embedded PNG/JPEG data URIs",
      );
    }
    return {
      sku: value.sku,
      name: value.name,
      description: value.description,
      price: value.price,
      image: value.image,
    };
  });
}

/** Server-only application template: pdfme JSX primitives, not React components. */
export async function catalogueV1(data: PdfmeJsonData) {
  const products = productsFrom(data);
  return renderToTemplate(
    <Document size="A4" margin={14}>
      {[0, 1].map((page) => (
        <Page>
          <Stack gap={6}>
            <Stack gap={1}>
              <Text height={12} size={26} color="#142A35">
                Atelier Collection
              </Text>
              <Text height={8} size={11} color="#526672">
                Synthetic product catalogue | EUR | Edition 1
              </Text>
            </Stack>
            {products.slice(page * 3, page * 3 + 3).map((product) => (
              <Box height={66} padding={6} background="#F2F5F5">
                <Row gap={8}>
                  <Image width={48} height={48} src={product.image} />
                  <Stack width={112} gap={2}>
                    <Text height={10} size={18} color="#142A35">
                      {product.name}
                    </Text>
                    <Text height={7} size={10} color="#526672">
                      {product.sku}
                    </Text>
                    <Text height={14} size={10} color="#526672">
                      {product.description}
                    </Text>
                    <Text
                      height={10}
                      size={16}
                      color="#142A35"
                    >{`${product.price.toFixed(2)} EUR`}</Text>
                  </Stack>
                </Row>
              </Box>
            ))}
            <Text
              height={6}
              size={9}
              color="#526672"
            >{`Page ${page + 1} / 2 | 3 products per page`}</Text>
          </Stack>
        </Page>
      ))}
    </Document>,
  );
}

export function createCatalogueProvider() {
  return createPdfmeJsxProvider({
    templates: { catalogue: { "1": catalogueV1 } },
    plugins: { text, image, rectangle },
    // The six embedded local illustrations account for most of this JSON fixture.
    maxInputBytes: 256 * 1024,
  });
}
