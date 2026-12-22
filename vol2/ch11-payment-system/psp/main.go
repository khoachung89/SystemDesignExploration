// psp is a stand-in payment service provider ("cổng thanh toán giả") for
// learning. It never touches real cards or money. It shows what a real
// provider does from the merchant's side:
//
//   - creates a payment session, idempotent on the merchant's reference
//   - serves a hosted page where the buyer picks an outcome
//   - sends signed webhooks, with retries, and can drop, repeat or delay them
//   - answers status queries, so a merchant can recover a lost webhook
//   - takes refunds, and produces a daily settlement file to reconcile against
package main

import (
	"log"
	"net/http"
	"os"
)

func env(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}

func main() {
	s := NewServer(Config{
		APIKey:        env("PSP_API_KEY", "psp-demo-key"),
		WebhookSecret: env("PSP_WEBHOOK_SECRET", "whsec-chi-de-hoc"),
		PublicURL:     env("PSP_PUBLIC_URL", "http://localhost:9000"),
		FeePerMille:   15,
	})
	addr := env("LISTEN", ":9000")
	log.Printf("psp listening on %s", addr)
	log.Fatal(http.ListenAndServe(addr, s.Routes()))
}
