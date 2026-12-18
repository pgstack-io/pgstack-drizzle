.PHONY: install build test login publish deprecate unpublish

install:
	pnpm install

build:
	pnpm run build

test:
	pnpm run test

login:
	npm login

publish: build
	npm publish --access public

deprecate:
	npm deprecate "@bemi-io/drizzle" "This package has been renamed to @pgstack-io/drizzle. Please install @pgstack-io/drizzle instead."

unpublish:
	@test -n "$(VERSION)" || (echo "Usage: make unpublish VERSION=x.y.z" && exit 1)
	npm unpublish @bemi-io/drizzle@$(VERSION) --force
