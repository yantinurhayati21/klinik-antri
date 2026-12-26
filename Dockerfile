# Build: the SDK image restores and publishes; the runtime image only carries the app.
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY Directory.Build.props Directory.Packages.props ./
COPY src/KlinikAntri.Domain/KlinikAntri.Domain.csproj src/KlinikAntri.Domain/
COPY src/KlinikAntri.Application/KlinikAntri.Application.csproj src/KlinikAntri.Application/
COPY src/KlinikAntri.Infrastructure/KlinikAntri.Infrastructure.csproj src/KlinikAntri.Infrastructure/
COPY src/KlinikAntri.Api/KlinikAntri.Api.csproj src/KlinikAntri.Api/
RUN dotnet restore src/KlinikAntri.Api/KlinikAntri.Api.csproj
COPY src/ src/
RUN dotnet publish src/KlinikAntri.Api/KlinikAntri.Api.csproj -c Release -o /app --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:10.0
# Npgsql probes for Kerberos (GSSAPI) at startup; without the library it logs an error.
RUN apt-get update && apt-get install -y --no-install-recommends libgssapi-krb5-2 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app .
ENV ASPNETCORE_ENVIRONMENT=Production PORT=8080
EXPOSE 8080
USER app
ENTRYPOINT ["dotnet", "KlinikAntri.Api.dll"]


