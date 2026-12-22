FROM nginx:1.29-alpine
# Fills ${NGINX_LOCAL_RESOLVERS} from /etc/resolv.conf so "resolve" works in Docker and k8s.
ENV NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1 API_HOST=api
COPY templates /etc/nginx/templates
EXPOSE 8080
