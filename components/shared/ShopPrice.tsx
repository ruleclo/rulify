import { formatNPR } from "@/lib/utils";
import { lineDiscountCut } from "@/lib/orderDiscount";
import { websiteLineDiscount, type WebsiteDiscount } from "@/lib/websiteDiscounts";

/** A product's price; with a website discount running, the lower price and the normal one crossed out. */
export function ShopPrice({ price, discount }: { price: number; discount: WebsiteDiscount | undefined }) {
  const cut = lineDiscountCut(websiteLineDiscount(discount, price), price);
  if (cut <= 0) return <>{formatNPR(price)}</>;
  return (
    <>
      <span className="sr-only">Now </span>{formatNPR(price - cut)}{" "}
      <span className="whitespace-nowrap text-[0.85em] font-medium text-muted-foreground">
        <span className="sr-only">was </span><s>{formatNPR(price)}</s>
      </span>
    </>
  );
}
